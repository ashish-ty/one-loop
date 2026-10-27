export function Placeholder({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="screen">
      <h1>{title}</h1>
      {children ?? <div className="empty muted">Nothing here yet.</div>}
    </div>
  );
}
