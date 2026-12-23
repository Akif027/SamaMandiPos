import { getSource } from "@/lib/sources";

export function SourceTag({ source }: { source?: string | null }) {
  const { name, color } = getSource(source);
  return (
    <span
      className="inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-bold leading-tight text-white"
      style={{ backgroundColor: color }}
    >
      {name}
    </span>
  );
}
