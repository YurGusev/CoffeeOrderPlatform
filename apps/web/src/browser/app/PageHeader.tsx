import { useEffect, useRef, type ReactElement, type ReactNode } from "react";
import { useLocation } from "react-router-dom";

export function PageHeader({
  action,
  children,
  description,
  eyebrow,
  summary,
}: Readonly<{
  action?: ReactNode;
  children: ReactNode;
  description: string;
  eyebrow: string;
  summary?: ReactNode;
}>): ReactElement {
  const location = useLocation();
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, [location.pathname]);
  return (
    <header className="page-header">
      <div className="page-header-copy">
        <p className="eyebrow">{eyebrow}</p>
        <h1 ref={headingRef} tabIndex={-1}>
          {children}
        </h1>
        <p className="page-description">{description}</p>
      </div>
      {summary || action ? (
        <div className="page-header-aside">
          {summary ? <div className="page-summary">{summary}</div> : null}
          {action}
        </div>
      ) : null}
    </header>
  );
}
