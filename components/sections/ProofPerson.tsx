import Image from "next/image";
import type { CustomerStory } from "@/content/customer-stories/types";
import { Iso } from "@/components/ui/Ltr";
import { cn } from "@/lib/utils";

/** The customer's face: round, like the portraits on the stories hub. Decorative to a
 *  screen reader, because the name is always written beside it. */
export function ProofPortrait({ story, size }: { story: CustomerStory; size: number }) {
  if (!story.image) return null;
  return (
    <span
      className="relative block flex-none overflow-hidden rounded-full outline outline-1 outline-[rgba(176,141,87,0.5)]"
      style={{ width: size, height: size }}
    >
      <Image src={story.image.src} alt="" fill sizes={`${size}px`} className="object-cover" />
    </span>
  );
}

/** Portrait, name, role and company: who is speaking, in text a crawler can read. */
export function ProofPerson({ story, size, className }: { story: CustomerStory; size: number; className?: string }) {
  return (
    <span className={cn("flex items-center gap-3.5", className)}>
      <ProofPortrait story={story} size={size} />
      <cite className="not-italic">
        <span className="block text-[15px] text-cream">
          <Iso>{story.customerName}</Iso>
        </span>
        <span className="mt-0.5 block font-assistant text-sm text-muted">
          <Iso>{story.customerRole}</Iso>
          {story.customerCompany && (
            <>
              {", "}
              <Iso>{story.customerCompany}</Iso>
            </>
          )}
        </span>
      </cite>
    </span>
  );
}
