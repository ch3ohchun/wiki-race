import { Link } from "react-router-dom";

interface GameMode {
  readonly key: string;
  readonly title: string;
  readonly description: string;
  readonly to: string;
}

const MODES: readonly GameMode[] = [
  { key: "daily", title: "每日挑戰", description: "全球共同的每日起點與終點", to: "/daily" },
  { key: "friend", title: "好友對戰", description: "建立私人房間，與朋友跨裝置競賽", to: "/friend" },
  { key: "quick", title: "快速配對", description: "即時配對一位對手", to: "/quick" },
  { key: "solo", title: "單人挑戰", description: "自選題目，記錄最佳路徑", to: "/solo" },
  {
    key: "politics",
    title: "條條大路通政治",
    description: "固定終點「政治」，自由起點",
    to: "/politics",
  },
];

export function Home() {
  return (
    <main className="mx-auto max-w-2xl px-4 py-12">
      <h1 className="text-3xl font-bold tracking-tight">WikiRace</h1>
      <p className="mt-2 text-gray-600">從一篇維基百科文章，只靠內部連結抵達目標。</p>
      <ul className="mt-8 grid gap-4 sm:grid-cols-2">
        {MODES.map((mode) => (
          <li key={mode.key}>
            <Link
              to={mode.to}
              className="block rounded-xl border border-gray-200 p-5 transition hover:border-gray-400 hover:shadow-sm"
            >
              <span className="text-lg font-semibold">{mode.title}</span>
              <span className="mt-1 block text-sm text-gray-500">{mode.description}</span>
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
