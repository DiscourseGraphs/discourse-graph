import { PublicPageShell } from "~/components/PublicPageShell";

const Layout = ({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement => <PublicPageShell>{children}</PublicPageShell>;

export default Layout;
