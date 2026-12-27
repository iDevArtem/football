import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import "../../styles/home-arena.css";

export interface GameButtonProps {
  variant?: "primary" | "ghost" | "card";
  icon?: ReactNode;
  children: ReactNode;
  onClick?: () => void;
  to?: string;
  href?: string;
  className?: string;
  ariaLabel?: string;
  disabled?: boolean;
}

export function GameButton({
  variant = "primary",
  icon,
  children,
  onClick,
  to,
  href,
  className = "",
  ariaLabel,
  disabled = false,
}: GameButtonProps) {
  const baseClass =
    variant === "card"
      ? "gm-play"
      : variant === "ghost"
        ? "gm-call gm-ghost"
        : "gm-call";
  const fullClass = className ? `${baseClass} ${className}` : baseClass;

  const content = (
    <>
      {icon}
      <span>{children}</span>
    </>
  );

  if (to) {
    return (
      <Link to={to} className={fullClass} aria-label={ariaLabel}>
        {content}
      </Link>
    );
  }

  if (href) {
    if (href.startsWith("/")) {
      return (
        <Link to={href} className={fullClass} aria-label={ariaLabel}>
          {content}
        </Link>
      );
    }
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className={fullClass}
        aria-label={ariaLabel}
      >
        {content}
      </a>
    );
  }

  return (
    <button
      type="button"
      className={fullClass}
      onClick={onClick}
      aria-label={ariaLabel}
      disabled={disabled}
    >
      {content}
    </button>
  );
}
