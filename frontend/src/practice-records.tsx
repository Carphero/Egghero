import { paperArt } from "./ui/common";
import { scenePicture, type Scene } from "./scenes";

export type Plan = { scene: string; goal: string; tip: string };
type Card = { id: string; scene: string; created: string };

async function read<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) throw new Error("practice_record_unavailable");
  return response.json();
}

export function savePlan(plan: Plan) {
  return read<Plan>("/api/practice/plan", {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(plan),
  });
}

function drawWrapped(ctx: CanvasRenderingContext2D, value: string, x: number, y: number, width: number, limit: number) {
  const lines: string[] = [];
  let line = "";
  for (const character of value) {
    if (character === "\n" || (line && ctx.measureText(line + character).width > width)) {
      lines.push(line);
      line = character === "\n" ? "" : character;
    } else {
      line += character;
    }
  }
  if (line) lines.push(line);
  if (lines.length > limit) {
    let last = lines[limit - 1];
    while (last && ctx.measureText(last + "…").width > width) last = last.slice(0, -1);
    lines[limit - 1] = last + "…";
  }
  lines.slice(0, limit).forEach((row, index) => ctx.fillText(row, x, y + 25 * index));
}

async function loadImage(url: string) {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

export async function saveCard(run: string, scene: Scene, title: string, endedAt: Date, feedback: string) {
  const sceneArt = scene.id === "temporary" ? undefined
    : scenePicture(scene.id);
  const [mascot, illustration] = await Promise.all([
    loadImage(paperArt("egg")), sceneArt ? loadImage(sceneArt) : undefined,
  ]);
  const canvas = document.createElement("canvas");
  canvas.width = 720;
  canvas.height = 860;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas_unavailable");
  const photo = { x: 34, y: 34, width: 652, height: 622 };
  ctx.fillStyle = "#fffdfa";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#eee7da";
  ctx.fillRect(photo.x, photo.y, photo.width, photo.height);
  ctx.save();
  ctx.beginPath();
  ctx.rect(photo.x, photo.y, photo.width, photo.height);
  ctx.clip();
  if (illustration) {
    const scale = Math.max(photo.width / illustration.width, photo.height / illustration.height);
    const sourceWidth = photo.width / scale;
    const sourceHeight = photo.height / scale;
    ctx.drawImage(illustration, (illustration.width - sourceWidth) / 2,
      (illustration.height - sourceHeight) / 2, sourceWidth, sourceHeight,
      photo.x, photo.y, photo.width, photo.height);
  }
  const eggWidth = illustration ? 118 : 290;
  ctx.drawImage(mascot, illustration ? 546 : 215, illustration ? 546 : 235, eggWidth, eggWidth * mascot.height / mascot.width);
  ctx.restore();
  ctx.strokeStyle = "#29241c34";
  ctx.strokeRect(photo.x + .5, photo.y + .5, photo.width - 1, photo.height - 1);
  ctx.fillStyle = "#242743";
  ctx.font = 'bold 31px "KaiTi", "STKaiti", "Microsoft YaHei", serif';
  ctx.fillText(title, 34, 710, 420);
  ctx.font = '17px "Segoe Print", "KaiTi", "Microsoft YaHei", sans-serif';
  ctx.textAlign = "right";
  ctx.fillText(new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" }).format(endedAt), 686, 710, 215);
  ctx.textAlign = "left";
  ctx.fillStyle = "#41445a";
  ctx.font = '19px "KaiTi", "STKaiti", "Microsoft YaHei", sans-serif';
  drawWrapped(ctx, feedback.trim(), 34, 747, 652, 3);
  ctx.fillStyle = "#76516f";
  ctx.font = '15px "Microsoft YaHei", sans-serif';
  ctx.fillText("✦  探访足迹", 34, 832);
  if (scene.id === "convenience") {
    ctx.textAlign = "right";
    ctx.fillText("场景示意", 686, 832);
  }
  const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob(
    (blob) => { if (blob) resolve(blob); else reject(new Error("png_unavailable")); },
    "image/png",
  ));
  return read<Card>("/api/practice/cards/" + run + "?" + new URLSearchParams({ scene: title }), {
    method: "PUT", headers: { "Content-Type": "image/png" }, body: png,
  });
}
