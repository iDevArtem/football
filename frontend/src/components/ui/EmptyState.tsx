import { isValidElement, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

export interface EmptyStateProps {
  icon: ReactNode | LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className = "",
}: EmptyStateProps) {
  let renderedIcon: ReactNode;
  if (isValidElement(icon)) {
    renderedIcon = icon;
  } else if (
    typeof icon === "function" ||
    (typeof icon === "object" && icon !== null && "$$typeof" in icon)
  ) {
    const IconComponent = icon as LucideIcon;
    renderedIcon = (
      <IconComponent
        size={38}
        strokeWidth={1.85}
        className="i"
        aria-hidden="true"
      />
    );
  } else {
    renderedIcon = icon as ReactNode;
  }

  return (
    <section className={className ? `panel empty ${className}` : "panel empty"}>
      <div className="emptyI" aria-hidden="true">
        {renderedIcon}
      </div>
      <h2>{title}</h2>
      <p className="muted">{description}</p>
      {action}
    </section>
  );
}
