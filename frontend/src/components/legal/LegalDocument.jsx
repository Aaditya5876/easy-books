import { Link } from 'react-router-dom';

// Terms / Privacy pages. A section has either `body` (a paragraph or a list of
// paragraphs) or `blocks`: { t: 'h' | 'p', x } for a clause heading or a
// paragraph, { t: 'ul', items } for a bullet list, { t: 'contact', rows } for
// label/value rows. `draft` shows the "pending legal review" notice.
function Block({ b }) {
  if (b.t === 'h') return <h3 className="text-sm font-semibold text-foreground mt-4 mb-1.5">{b.x}</h3>;
  if (b.t === 'ul') {
    return (
      <ul className="list-disc pl-5 space-y-1 mb-2 text-sm text-muted-foreground leading-relaxed marker:text-muted-foreground/60">
        {b.items.map((item, i) => <li key={i}>{item}</li>)}
      </ul>
    );
  }
  if (b.t === 'contact') {
    return (
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm mb-2">
        {b.rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-foreground break-words">{value}</dd>
          </div>
        ))}
      </dl>
    );
  }
  return <p className="text-sm text-muted-foreground leading-relaxed mb-2 last:mb-0">{b.x}</p>;
}

function sectionBlocks(s) {
  if (s.blocks) return s.blocks;
  return (Array.isArray(s.body) ? s.body : [s.body]).map((x) => ({ t: 'p', x }));
}

export default function LegalDocument({ title, lastUpdated, effective, intro, sections, other, draft = true, showContents = false }) {
  const sectionId = (s, i) => `section-${s.n ?? i + 1}`;
  const heading = (s) => (s.n != null ? `${s.n}. ${s.title}` : s.title);

  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-3xl mx-auto px-6 py-12">
        <div className="mb-8 flex items-center justify-between">
          <Link to="/login" className="text-sm text-muted-foreground hover:text-foreground">← Back</Link>
          {other && <Link to={other.to} className="text-sm text-primary hover:underline">{other.label}</Link>}
        </div>

        {draft && (
          <div className="mb-2 inline-block px-2.5 py-1 rounded-md bg-amber-100 text-amber-800 text-xs font-semibold uppercase tracking-wide">
            Draft — pending legal review
          </div>
        )}
        <h1 className="text-2xl font-bold mb-1">{title}</h1>
        <p className="text-sm text-muted-foreground mb-8">
          {effective && <>Effective date: {effective} · </>}Last updated: {lastUpdated}
        </p>

        {intro?.length > 0 && (
          <div className="mb-8">
            {intro.map((p, i) => <p key={i} className="text-sm text-muted-foreground leading-relaxed mb-2">{p}</p>)}
          </div>
        )}

        {showContents && (
          <nav aria-label="Contents" className="mb-10 rounded-lg border bg-muted/30 p-4">
            <h2 className="text-sm font-semibold mb-2">Contents</h2>
            <ol className="grid sm:grid-cols-2 gap-x-6 gap-y-1 text-xs">
              {sections.map((s, i) => (
                <li key={sectionId(s, i)}>
                  <a href={`#${sectionId(s, i)}`} className="text-muted-foreground hover:text-primary hover:underline">{heading(s)}</a>
                </li>
              ))}
            </ol>
          </nav>
        )}

        <div className="space-y-8">
          {sections.map((s, i) => (
            <section key={sectionId(s, i)} id={sectionId(s, i)} className="scroll-mt-6">
              <h2 className="text-base font-semibold mb-2">{heading(s)}</h2>
              {sectionBlocks(s).map((b, j) => <Block key={j} b={b} />)}
            </section>
          ))}
        </div>

        {draft && (
          <p className="mt-10 pt-6 border-t text-xs text-muted-foreground">
            This draft is being reviewed by a lawyer in Nepal and may change. Words in [square brackets] are still to be filled in.
          </p>
        )}
      </div>
    </div>
  );
}
