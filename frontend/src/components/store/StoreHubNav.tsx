import Link from "next/link";

export type StoreHubSection = "recipes" | "manuals" | "supplies";

interface StoreHubNavProps {
  active: StoreHubSection;
  pendingSuppliesCount: number;
}

export function StoreHubNav({
  active,
  pendingSuppliesCount,
}: StoreHubNavProps) {
  const items: { key: StoreHubSection; href: string; label: string }[] = [
    { key: "recipes", href: "/store/recipes", label: "레시피" },
    { key: "manuals", href: "/store/manuals", label: "매뉴얼" },
    {
      key: "supplies",
      href: "/store/supplies",
      label:
        pendingSuppliesCount > 0
          ? `필요 물품 (${pendingSuppliesCount})`
          : "필요 물품",
    },
  ];

  return (
    <nav
      aria-label="매장 허브 메뉴"
      className="grid max-w-[480px] grid-cols-3 gap-1 rounded-[11px] border border-border-line bg-[#1d201b] p-1"
    >
      {items.map((item) => {
        const isCurrent = item.key === active;
        return (
          <Link
            key={item.key}
            href={item.href}
            aria-current={isCurrent ? "page" : undefined}
            className={`flex min-h-[38px] items-center justify-center rounded-[8px] px-2 text-xs font-bold transition-colors sm:text-sm ${
              isCurrent
                ? "bg-[#373a31] text-[#ffe1a5]"
                : "text-[#b4b8aa] hover:text-ink-primary"
            }`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
