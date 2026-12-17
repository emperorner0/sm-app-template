"use client";

import { useState } from "react";
import { CardImage } from "@/components/patterns/card-image";

/** An ad's image, or nothing: an image that fails to load drops its slot instead of leaving an empty box. */
export function AdThumbnail({ src }: { src: string }) {
  const [isUnavailable, setIsUnavailable] = useState(false);
  if (isUnavailable) return null;
  return (
    <span aria-hidden className="flex size-10 shrink-0 overflow-hidden rounded-md">
      <CardImage
        src={src}
        alt=""
        fallback={null}
        onUnavailable={() => setIsUnavailable(true)}
        className="size-full bg-transparent object-cover"
      />
    </span>
  );
}
