import Image from "next/image";
import { formatBusinessDateKr } from "@/lib/time/format";

export interface HandoverMemoData {
  businessDate: string;
  memo: string | null;
  noIssue: boolean;
  closedByName: string | null;
}

interface HandoverPaperCardProps {
  handover: HandoverMemoData | null;
  title?: string;
}

export function HandoverPaperCard({
  handover,
  title = "전일 전달사항",
}: HandoverPaperCardProps) {
  const displayText = !handover
    ? "전일 특이사항이 없습니다."
    : handover.noIssue || !handover.memo
      ? "전달할 특이사항이 없었습니다."
      : handover.memo;

  return (
    <article
      className="relative overflow-hidden rounded-[15px] border border-[#c8bc9e] bg-[#e8dfc5] p-5 text-[#383325] shadow-[inset_0_1px_0_#f3ecd9]"
      style={{
        backgroundImage:
          "radial-gradient(rgba(56, 51, 37, 0.06) 1px, transparent 0)",
        backgroundSize: "12px 12px",
      }}
    >
      <Image
        src="/images/menu-glass.webp"
        alt=""
        aria-hidden="true"
        width={96}
        height={130}
        className="pointer-events-none absolute -right-2 -top-2 w-[78px] rotate-[8deg] opacity-25 mix-blend-multiply select-none"
      />

      <div className="relative z-[1]">
        <div className="flex items-center gap-2">
          <span className="rounded bg-[#383325] px-2 py-0.5 text-[11px] font-bold text-[#e8dfc5]">
            마감 노트
          </span>
          <h2 className="text-lg font-extrabold tracking-tight text-[#383325]">
            {title}
          </h2>
        </div>

        <p className="mt-3 whitespace-pre-wrap text-[14.5px] leading-[1.7] text-[#494330]">
          {displayText}
        </p>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-dashed border-[#b6a98a] pt-2.5 text-xs font-medium text-[#6a5e42]">
          <span>
            {handover
              ? `${formatBusinessDateKr(handover.businessDate)} 마감 기록`
              : "첫 영업일 · 이전 마감 기록 없음"}
          </span>
          {handover?.closedByName && <span>작성: {handover.closedByName}</span>}
        </div>
      </div>
    </article>
  );
}
