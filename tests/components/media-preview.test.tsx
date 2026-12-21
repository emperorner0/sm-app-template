import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MediaPreview, type PreviewMedia } from "@/components/patterns/media-preview";

const TWO_IMAGES: PreviewMedia[] = [
  { kind: "image", src: "https://cdn.example.com/one.jpg" },
  { kind: "image", src: "https://cdn.example.com/two.jpg" },
];

describe("MediaPreview", () => {
  it("renders controls as a sibling of the scrollable track and wires aria-controls to the track id", () => {
    render(<MediaPreview items={TWO_IMAGES} title="Summer hero" fallback={<span>Fallback</span>} />);
    const outer = screen.getByRole("group", { name: "Summer hero media" });
    const track = screen.getByRole("group", { name: "Scrollable media" });
    const prev = screen.getByRole("button", { name: "Previous media" });
    const next = screen.getByRole("button", { name: "Next media" });

    expect(track.id).toBeTruthy();
    expect(track).toHaveAttribute("tabindex", "0");
    expect(prev).toHaveAttribute("aria-controls", track.id);
    expect(next).toHaveAttribute("aria-controls", track.id);
    expect(track.contains(prev)).toBe(false);
    expect(track.contains(next)).toBe(false);
    expect(outer.contains(prev)).toBe(true);
    expect(outer.contains(next)).toBe(true);
    expect(track.children).toHaveLength(TWO_IMAGES.length);
    expect(prev).toBeEnabled();
    expect(next).toBeEnabled();
    expect(screen.getByText("Image 1 of 2")).toBeVisible();
  });

  it("hides the track's scrollbar and overlays the arrows and counter inside the image frame", () => {
    render(<MediaPreview items={TWO_IMAGES} title="Summer hero" fallback={<span>Fallback</span>} />);
    const outer = screen.getByRole("group", { name: "Summer hero media" });
    const track = screen.getByRole("group", { name: "Scrollable media" });
    const frame = track.parentElement;

    expect(track.className).toContain("[scrollbar-width:none]");
    expect(frame).not.toBe(outer);
    expect(frame).toHaveClass("relative");
    expect(frame?.contains(screen.getByRole("button", { name: "Previous media" }))).toBe(true);
    expect(frame?.contains(screen.getByRole("button", { name: "Next media" }))).toBe(true);
    expect(frame?.contains(screen.getByText("Image 1 of 2"))).toBe(true);
    expect(outer).not.toHaveClass("pb-9");
  });

  it("loops: Previous on the first slide goes to the last, Next on the last goes to the first", () => {
    const items: PreviewMedia[] = [...TWO_IMAGES, { kind: "image", src: "https://cdn.example.com/three.jpg" }];
    render(<MediaPreview items={items} title="Summer hero" fallback={<span>Fallback</span>} />);
    const track = screen.getByRole("group", { name: "Scrollable media" });
    const scrollTo = vi.fn();
    Object.assign(track, { scrollTo });
    Object.defineProperty(track, "clientWidth", { value: 300, configurable: true });

    fireEvent.click(screen.getByRole("button", { name: "Previous media" }));
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 600 });

    Object.defineProperty(track, "scrollLeft", { value: 600, configurable: true });
    fireEvent.scroll(track);
    expect(screen.getByText("Image 3 of 3")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Next media" }));
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 0 });
  });

  it("ignores scroll events when clientWidth is zero instead of setting index to NaN", () => {
    render(<MediaPreview items={TWO_IMAGES} title="Summer hero" fallback={<span>Fallback</span>} />);
    const track = screen.getByRole("group", { name: "Scrollable media" });
    Object.defineProperty(track, "clientWidth", { value: 0, configurable: true });
    Object.defineProperty(track, "scrollLeft", { value: 240, configurable: true });

    fireEvent.scroll(track);

    expect(screen.getByText("Image 1 of 2")).toBeVisible();
  });

  it("advances slide index on scroll with a positive clientWidth and pauses off-slide playing videos", () => {
    const items: PreviewMedia[] = [
      { kind: "video", src: "https://cdn.example.com/clip.mp4", poster: null },
      { kind: "image", src: "https://cdn.example.com/two.jpg" },
    ];
    render(<MediaPreview items={items} title="Video hero" fallback={<span>Fallback</span>} />);
    fireEvent.click(screen.getByRole("button", { name: "Play Video hero, video 1" }));
    const track = screen.getByRole("group", { name: "Scrollable media" });
    const video = track.querySelector("video");
    if (!video) throw new Error("Expected video element after clicking play");
    const pause = vi.spyOn(video, "pause").mockImplementation(() => {});
    Object.defineProperty(video, "paused", { value: false, configurable: true });
    Object.defineProperty(track, "clientWidth", { value: 300, configurable: true });
    Object.defineProperty(track, "scrollLeft", { value: 300, configurable: true });

    fireEvent.scroll(track);

    expect(screen.getByText("Image 2 of 2")).toBeVisible();
    expect(pause).toHaveBeenCalledTimes(1);
  });

  it("pauses a playing YouTube embed when its slide scrolls away", () => {
    const items: PreviewMedia[] = [
      { kind: "video", src: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", poster: null },
      { kind: "image", src: "https://cdn.example.com/two.jpg" },
    ];
    render(<MediaPreview items={items} title="Video hero" fallback={<span>Fallback</span>} />);
    fireEvent.click(screen.getByRole("button", { name: "Play Video hero, video 1" }));
    const frame = screen.getByTitle("Video hero, video 1") as HTMLIFrameElement;
    if (!frame.contentWindow) throw new Error("Expected the embed to have a window");
    const post = vi.spyOn(frame.contentWindow, "postMessage").mockImplementation(() => {});
    const track = screen.getByRole("group", { name: "Scrollable media" });
    Object.defineProperty(track, "clientWidth", { value: 300, configurable: true });

    // Scrolling within its own slide leaves it playing.
    Object.defineProperty(track, "scrollLeft", { value: 0, configurable: true });
    fireEvent.scroll(track);
    expect(post).not.toHaveBeenCalled();

    Object.defineProperty(track, "scrollLeft", { value: 300, configurable: true });
    fireEvent.scroll(track);
    expect(post).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({ event: "command", func: "pauseVideo", args: [] }),
      "https://www.youtube-nocookie.com",
    );
  });

  it("drops an image slide whose sources all fail and counts only the remaining slides", () => {
    const items: PreviewMedia[] = [
      {
        kind: "image",
        src: "https://www.facebook.com/ads/image/?d=one",
        fallbackSrc: "https://cdn.example.com/one.jpg",
      },
      { kind: "image", src: "https://www.facebook.com/ads/image/?d=two" },
      { kind: "image", src: "https://cdn.example.com/three.jpg" },
    ];
    render(<MediaPreview items={items} title="Summer hero" fallback={<span>Fallback</span>} />);
    expect(screen.getByText("Image 1 of 3")).toBeVisible();

    // The first slide's blocked link falls back to its thumbnail and keeps the slide.
    fireEvent.error(screen.getByRole("img", { name: "Summer hero, image 1" }));
    expect(screen.getByRole("img", { name: "Summer hero, image 1" })).toHaveAttribute(
      "src",
      "https://cdn.example.com/one.jpg",
    );
    // The second has no other URL, so its slide is removed rather than showing the text.
    fireEvent.error(screen.getByRole("img", { name: "Summer hero, image 2" }));

    const track = screen.getByRole("group", { name: "Scrollable media" });
    expect(track.children).toHaveLength(2);
    expect(screen.queryByText("Fallback")).not.toBeInTheDocument();
    expect(screen.getByText("Image 1 of 2")).toBeVisible();
    expect(screen.getByRole("img", { name: "Summer hero, image 2" })).toHaveAttribute(
      "src",
      "https://cdn.example.com/three.jpg",
    );
  });

  it("shows the fallback once, without controls, when every image fails", () => {
    render(<MediaPreview items={TWO_IMAGES} title="Summer hero" fallback={<span>Fallback</span>} />);
    fireEvent.error(screen.getByRole("img", { name: "Summer hero, image 1" }));
    fireEvent.error(screen.getByRole("img", { name: "Summer hero, image 1" }));
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.getAllByText("Fallback")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Next media" })).toBeNull();
  });

  it("omits controls and scrollable tab stop when there is only one media item", () => {
    render(<MediaPreview items={TWO_IMAGES.slice(0, 1)} title="Single hero" fallback={<span>Fallback</span>} />);
    const outer = screen.getByRole("group", { name: "Single hero media" });
    expect(screen.queryByRole("button", { name: "Previous media" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Next media" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Scrollable media" })).toBeNull();
    expect(outer.firstElementChild).not.toHaveAttribute("tabindex");
  });
});
