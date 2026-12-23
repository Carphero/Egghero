export type View = "book" | "sketch" | "rehearsal" | "chat" | "settings";
export type PrimaryTab = "book" | "sketch" | "rehearsal" | "chat";

export const navigation: Record<View, string> = {
  book: "魔法书",
  sketch: "魔法画板",
  rehearsal: "场景预演",
  chat: "支持对话",
  settings: "设置",
};

export const primaryTabs: readonly PrimaryTab[] = ["book", "sketch", "rehearsal", "chat"];

const paths = {
  book: "M4 5.5A2.5 2.5 0 0 1 6.5 3H12v17H6.5A2.5 2.5 0 0 0 4 22V5.5ZM20 5.5A2.5 2.5 0 0 0 17.5 3H12v17h5.5a2.5 2.5 0 0 1 2.5 2V5.5Z",
  sketch: "M12 3l1.8 4.4L18 9l-4.2 1.6L12 15l-1.8-4.4L6 9l4.2-1.6L12 3ZM4 19l5.5-5.5M14.5 18.5l5-5",
  rehearsal: "M17 8a7 7 0 1 0-3 11m4-16 1.2 3.8L23 8l-3.8 1.2L18 13l-1.2-3.8L13 8l3.8-1.2ZM3 17c-2 5 8 2 13-2",
  chat: "M21 11c0 5-4 8-9 8H9l-5 3 1-5a8 8 0 0 1-2-6c0-5 4-8 9-8s9 3 9 8ZM8 10h8m-8 4h5",
  settings: "M3 6h7m5 0h6M3 12h12m4 0h2M3 18h3m5 0h10M12 4v4m5 2v4M8 16v4",
  mic: "M12 2a3.5 3.5 0 0 0-3.5 3.5v6a3.5 3.5 0 0 0 7 0v-6A3.5 3.5 0 0 0 12 2ZM5 11v1a7 7 0 0 0 14 0v-1m-7 8v3m-4 0h8",
  arrow: "M4 12h15m-6-6 6 6-6 6",
};

export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
