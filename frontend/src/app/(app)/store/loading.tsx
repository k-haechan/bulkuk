export default function StoreHubLoading() {
  return (
    <div
      aria-busy="true"
      aria-label="매장 가이드를 불러오는 중"
      className="mx-auto flex w-full max-w-[960px] animate-pulse flex-col gap-5 pb-10"
    >
      <div className="flex items-end justify-between gap-3">
        <div className="space-y-2">
          <div className="h-3.5 w-28 rounded bg-[#292b27]" />
          <div className="h-7 w-40 rounded-lg bg-[#292b27]" />
        </div>
        <div className="h-10 w-24 rounded-[9px] bg-[#362c1c]" />
      </div>

      {/* 3-segment StoreHubNav skeleton */}
      <div className="grid grid-cols-3 gap-1.5 rounded-[12px] border border-border-line bg-[#1d201b] p-1">
        <div className="h-9 rounded-[9px] bg-[#373a31]" />
        <div className="h-9 rounded-[9px] bg-[#252822]" />
        <div className="h-9 rounded-[9px] bg-[#252822]" />
      </div>

      {/* Card Grid Skeleton */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, idx) => (
          <div
            key={idx}
            className="overflow-hidden rounded-[14px] border border-border-line bg-bg-surface"
          >
            <div className="aspect-[4/3] w-full bg-[#1a1d19]" />
            <div className="space-y-2 p-3">
              <div className="h-4 w-3/4 rounded bg-[#292b27]" />
              <div className="h-3 w-full rounded bg-[#292b27]/75" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
