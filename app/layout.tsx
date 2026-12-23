export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body style={{ fontFamily: "system-ui", padding: 32 }}>{children}</body></html>;
}
