import { forwardRef, type ButtonHTMLAttributes } from "react";

type ButtonVariant = "default" | "primary" | "ghost" | "outline" | "error";
type ButtonSize = "xs" | "sm" | "md" | "lg";

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  block?: boolean;
  circle?: boolean;
  square?: boolean;
};

const variantClassName: Record<ButtonVariant, string> = {
  default: "",
  primary: "ui-button-primary",
  ghost: "ui-button-ghost",
  outline: "ui-button-outline",
  error: "ui-button-error",
};

const sizeClassName: Record<ButtonSize, string> = {
  xs: "ui-button-xs",
  sm: "ui-button-sm",
  md: "",
  lg: "ui-button-lg",
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    className,
    variant = "default",
    size = "md",
    type = "button",
    block = false,
    circle = false,
    square = false,
    ...props
  },
  ref
) {
  const classNames = [
    "ui-button",
    variantClassName[variant],
    sizeClassName[size],
    block ? "ui-button-block" : "",
    circle ? "ui-button-circle" : "",
    square ? "ui-button-square" : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return <button ref={ref} type={type} className={classNames} {...props} />;
});
