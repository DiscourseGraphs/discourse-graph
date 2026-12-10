import http from "node:http";
import https from "node:https";
import dns from "node:dns";
import net from "node:net";

const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 10_000;
// An image larger than the response limit could never be returned anyway.
export const MAX_IMAGE_BYTES = 4_400_000;

const nonPublic = new net.BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
] as const)
  nonPublic.addSubnet(address, prefix, "ipv4");
for (const [address, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["64:ff9b::", 96],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const)
  nonPublic.addSubnet(address, prefix, "ipv6");

// No ::ffff:0:0/96 rule: BlockList also applies it to every plain IPv4
// address. isPublicAddress unwraps mapped addresses instead.

/** True for an address on the public internet, false for private, loopback or link-local ones. */
export const isPublicAddress = (address: string): boolean => {
  const family = net.isIP(address);
  if (family === 0) return false;
  // IPv4-mapped IPv6 addresses are checked as the IPv4 address they carry.
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return isPublicAddress(mapped[1]!);
  return !nonPublic.check(address, family === 4 ? "ipv4" : "ipv6");
};

/** Shared by every image of one request, so a request cannot fetch unbounded bytes. */
export type ImageBudget = {
  remainingBytes: number;
  /**
   * Set once an image is cut off for size and never cleared: a later refund
   * from another failed image must not hide that the export is incomplete.
   */
  exceeded?: boolean;
};

export type ImageLoader = {
  load: (url: string) => Promise<Buffer>;
  /** True once the request's images exceed the response limit together. */
  isOverBudget: () => boolean;
};

/**
 * Returns a loader for one request: it shares a byte budget across images and
 * fetches each URL once, since react-pdf asks for an image more than once.
 */
export const createImageLoader = (options: FetchOptions = {}): ImageLoader => {
  const budget: ImageBudget = { remainingBytes: MAX_IMAGE_BYTES };
  const cache = new Map<string, Promise<Buffer>>();
  const isOverBudget = (): boolean => budget.exceeded === true;
  return {
    isOverBudget,
    load: (url) => {
      let image = cache.get(url);
      if (!image) {
        image = isOverBudget()
          ? Promise.reject(new Error(`Image budget spent: ${url}`))
          : fetchPublicImage(url, { budget, ...options });
        cache.set(url, image);
      }
      return image;
    },
  };
};

type FetchOptions = {
  budget?: ImageBudget | null;
  isAllowedAddress?: (address: string) => boolean;
  /** Total time for the fetch, redirects included. */
  timeoutMs?: number;
};

class ImageTooLargeError extends Error {}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8]);

/**
 * react-pdf would also accept an SVG, but throws on any SVG text in a font it
 * has not registered, such as sans-serif, and that fails the whole export.
 */
const isPngOrJpeg = (image: Buffer): boolean =>
  image.subarray(0, 4).equals(PNG_SIGNATURE) ||
  image.subarray(0, 2).equals(JPEG_SIGNATURE);

type Hop = { redirect: string } | { image: Buffer };

/** One HTTP request, without following a redirect. */
const fetchOnce = ({
  url,
  budget,
  isAllowedAddress,
  deadline,
}: {
  url: string;
  budget: ImageBudget | null;
  isAllowedAddress: (address: string) => boolean;
  deadline: number;
}): Promise<Hop> =>
  new Promise((resolve, reject) => {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return reject(new Error(`Invalid image URL: ${url}`));
    }
    const client =
      parsed.protocol === "https:"
        ? https
        : parsed.protocol === "http:"
          ? http
          : null;
    if (!client) return reject(new Error(`Refused image URL: ${url}`));
    // Node does not call lookup for an IP address host, so check it here.
    const literal = parsed.hostname.replace(/^\[(.*)\]$/, "$1");
    if (net.isIP(literal) && !isAllowedAddress(literal))
      return reject(new Error(`Refused image host: ${parsed.hostname}`));

    const lookup: net.LookupFunction = (hostname, options, callback) =>
      dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
        if (error) return callback(error, "", 0);
        const refused = addresses.find(
          ({ address }) => !isAllowedAddress(address),
        );
        if (refused || !addresses.length)
          return callback(new Error(`Refused image host: ${hostname}`), "", 0);
        if (options.all) return callback(null, addresses, 0);
        callback(null, addresses[0]!.address, addresses[0]!.family);
      });

    // A failed fetch gives its bytes back, so it cannot cause a false 413.
    let charged = 0;
    const fail = (error: Error): void => {
      if (budget) {
        if (error instanceof ImageTooLargeError) budget.exceeded = true;
        else budget.remainingBytes += charged;
      }
      charged = 0;
      clearTimeout(timer);
      reject(error);
    };

    const request = client.get(parsed, { lookup }, (response) => {
      const { statusCode = 0, headers } = response;
      if (statusCode >= 300 && statusCode < 400 && headers.location) {
        response.resume();
        clearTimeout(timer);
        // A throw here would escape the promise and crash the process.
        try {
          return resolve({
            redirect: new URL(headers.location, parsed).toString(),
          });
        } catch {
          return reject(new Error(`Invalid redirect from ${url}`));
        }
      }
      if (statusCode !== 200) {
        response.resume();
        clearTimeout(timer);
        return reject(new Error(`Image fetch failed (${statusCode}): ${url}`));
      }
      const chunks: Buffer[] = [];
      let size = 0;
      let formatChecked = false;
      // Checked on the first bytes, so a refused format is not downloaded.
      const refuseFormat = (head: Buffer): boolean => {
        formatChecked = true;
        if (isPngOrJpeg(head)) return false;
        fail(new Error(`Not a PNG or JPEG image: ${url}`));
        request.destroy();
        return true;
      };
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        chunks.push(chunk);
        if (budget) {
          budget.remainingBytes -= chunk.length;
          charged += chunk.length;
        }
        // Format before size: a refused file must not count as cut off for
        // size, which would fail the export with 413.
        if (!formatChecked && size >= 4 && refuseFormat(Buffer.concat(chunks)))
          return;
        if (size > MAX_IMAGE_BYTES || (budget && budget.remainingBytes < 0)) {
          // Reject first: destroying the socket can still emit "end".
          fail(new ImageTooLargeError(`Image too large: ${url}`));
          request.destroy();
        }
      });
      response.on("end", () => {
        clearTimeout(timer);
        const image = Buffer.concat(chunks);
        if (!formatChecked && refuseFormat(image)) return;
        resolve({ image });
      });
      response.on("error", fail);
    });
    // The socket timeout option only fires when the connection is idle, so a
    // slow trickle needs this overall deadline.
    const timer = setTimeout(
      () => request.destroy(new Error(`Image fetch timed out: ${url}`)),
      Math.max(0, deadline - Date.now()),
    );
    request.on("error", (error) => {
      clearTimeout(timer);
      fail(error);
    });
  });

/**
 * Fetches an image for the PDF renderer. The address is checked after DNS
 * resolution, on the socket that is actually used, so a hostname or redirect
 * that points at an internal service is refused.
 */
export const fetchPublicImage = async (
  url: string,
  {
    budget = null,
    isAllowedAddress = isPublicAddress,
    timeoutMs = TIMEOUT_MS,
  }: FetchOptions = {},
): Promise<Buffer> => {
  const deadline = Date.now() + timeoutMs;
  let current = url;
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    const hop = await fetchOnce({
      url: current,
      budget,
      isAllowedAddress,
      deadline,
    });
    if ("image" in hop) return hop.image;
    current = hop.redirect;
  }
  throw new Error(`Too many redirects: ${url}`);
};
