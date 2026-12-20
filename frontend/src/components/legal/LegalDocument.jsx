import { Link } from 'react-router-dom';

// Terms / Privacy pages. DRAFT until a Nepal-qualified lawyer reviews them;
// the banner says so on the page.
export default function LegalDocument({ title, lastUpdated, sections, other }) {
  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-3xl mx-auto px-6 py-12">
        <div className="mb-8 flex items-center justify-between">
          <Link to="/login" className="text-sm text-muted-foreground hover:text-foreground">← Back</Link>
          {other && <Link to={other.to} className="text-sm text-primary hover:underline">{other.label}</Link>}
        </div>

        <div className="mb-2 inline-block px-2.5 py-1 rounded-md bg-amber-100 text-amber-800 text-xs font-semibold uppercase tracking-wide">
          Draft — pending legal review
        </div>
        <h1 className="text-2xl font-bold mb-1">{title}</h1>
        <p className="text-sm text-muted-foreground mb-8">Last updated: {lastUpdated}</p>

        <div className="space-y-6">
          {sections.map((s) => (
            <section key={s.title}>
              <h2 className="text-base font-semibold mb-1.5">{s.title}</h2>
              {(Array.isArray(s.body) ? s.body : [s.body]).map((p, i) => (
                <p key={i} className="text-sm text-muted-foreground leading-relaxed mb-2 last:mb-0">{p}</p>
              ))}
            </section>
          ))}
        </div>

        <p className="mt-10 pt-6 border-t text-xs text-muted-foreground">
          This draft is being reviewed by a lawyer in Nepal and may change. Words in [square brackets] are still to be filled in.
        </p>
      </div>
    </div>
  );
}
