import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

function cn(...inputs: ClassValue[]): string {
  const merged = twMerge(clsx(inputs));

  return merged;
}

export { cn };
