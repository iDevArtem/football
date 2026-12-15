import type { ReactNode } from "react";

export interface SectionHeadingProps {
  as?: "h1" | "h2" | "h3";
  className?: string;
  children: ReactNode;
}

export function SectionHeading({
  as: Tag = "h2",
  className = "",
  children,
}: SectionHeadingProps) {
  return (
    <Tag className={className ? `slash ${className}` : "slash"}>
      {children}
    </Tag>
  );
}
