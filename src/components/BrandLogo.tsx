import Image from "next/image";

/** Restaurant logo. public/logo.png is made by scripts/make-icons.mjs. */
export function BrandLogo({ className }: { className?: string }) {
  return (
    <Image
      src="/logo.png"
      alt="Sama Mandi"
      width={720}
      height={478}
      priority
      unoptimized
      className={`h-auto ${className || ""}`}
    />
  );
}
