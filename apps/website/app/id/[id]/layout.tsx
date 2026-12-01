import Link from "next/link";
import "~/globals.css";

const PublicNoteLayout = ({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement => (
  <div className="min-h-screen bg-stone-50 text-stone-900">
    <header className="border-b border-stone-200 bg-white">
      <div className="mx-auto max-w-5xl px-5 py-3.5 sm:px-8">
        <Link
          href="/"
          prefetch={false}
          className="inline-block border-l-2 border-primary pl-2.5 text-sm font-semibold hover:underline"
        >
          Discourse Graphs
        </Link>
      </div>
    </header>
    <main className="mx-auto max-w-[72ch] px-5 pb-16 pt-9 sm:px-8 sm:pt-14">
      {children}
    </main>
  </div>
);

export default PublicNoteLayout;
