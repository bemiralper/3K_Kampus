"use client";

import Link from "next/link";
import { ReactNode } from "react";
import { MessageCircle } from "lucide-react";
import { useCommHubEmbedded } from "./CommHubTabs";
import "./communication.css";

export interface BreadcrumbItem {
  label: string;
  href?: string;
}

interface CommunicationPageShellProps {
  title: string;
  titleAs?: "h1" | "h2";
  hideTitle?: boolean;
  subtitle?: string;
  icon?: ReactNode;
  breadcrumbs?: BreadcrumbItem[];
  actions?: ReactNode;
  children: ReactNode;
  maxWidth?: number | "full";
  className?: string;
}

export default function CommunicationPageShell({
  title,
  titleAs = "h1",
  hideTitle = false,
  subtitle,
  icon = <MessageCircle size={20} strokeWidth={2} />,
  breadcrumbs,
  actions,
  children,
  maxWidth,
  className = "",
}: CommunicationPageShellProps) {
  const embedded = useCommHubEmbedded();
  const TitleTag = titleAs;
  const style =
    maxWidth === "full"
      ? { maxWidth: "none" }
      : maxWidth
        ? { maxWidth }
        : undefined;

  if (embedded) {
    return (
      <div className={`comm-hub-panel${className ? ` ${className}` : ""}`}>
        {(subtitle || actions) && (
          <div className="comm-hub-panel-bar">
            {subtitle ? <p className="comm-hub-panel-sub">{subtitle}</p> : <span />}
            {actions ? <div className="comm-hub-panel-actions">{actions}</div> : null}
          </div>
        )}
        {children}
      </div>
    );
  }

  return (
    <div className={`comm-page${className ? ` ${className}` : ""}`} style={style}>
      <header className={`comm-page-header${hideTitle ? " is-compact" : ""}`}>
        {breadcrumbs && breadcrumbs.length > 0 && (
          <nav className="comm-breadcrumbs" aria-label="Breadcrumb">
            {breadcrumbs.map((item, i) => (
              <span key={`${item.label}-${i}`} style={{ display: "contents" }}>
                {i > 0 && <span className="comm-breadcrumbs-sep">/</span>}
                {item.href ? (
                  <Link href={item.href}>{item.label}</Link>
                ) : (
                  <span>{item.label}</span>
                )}
              </span>
            ))}
          </nav>
        )}
        {hideTitle ? (
          <TitleTag className="sr-only">{title}</TitleTag>
        ) : (
          <div className="comm-page-title-row">
            <div className="comm-page-title-block">
              <div className="comm-page-icon" aria-hidden="true">
                {icon}
              </div>
              <div>
                <TitleTag>{title}</TitleTag>
                {subtitle && <p className="comm-page-subtitle">{subtitle}</p>}
              </div>
            </div>
            {actions && <div>{actions}</div>}
          </div>
        )}
      </header>
      {children}
    </div>
  );
}
