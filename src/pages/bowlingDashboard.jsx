import React, { useEffect, useMemo, useState } from "react";
import {
  FALLBACK_CSV,
  parseScoresCsv,
  computePlayerStats,
  runMonteCarlo,
  FALLBACK_GAMES_CSV,
  parseGameLogCsv,
  computeGameByGameStats,
} from "../utils/bowlingEngine";
import "./bowlingDashboard.css";

// Replace these with your "File > Share > Publish to web > CSV" Google Sheets links:
const SHEET_CSV_URL = import.meta.env.VITE_BOWLING_STATS_SHEET_URL || "";
const GAMES_CSV_URL = import.meta.env.VITE_BOWLING_GAMES_SHEET_URL || "";
const PASSCODE = import.meta.env.VITE_BOWLING_STATS_PASSCODE || "";

// Original 7 colors + 7 additional distinct colors for expanding rosters
const PALETTE = [
  "#38bdf8", // Sky Blue
  "#f97316", // Orange
  "#4ade80", // Green
  "#c084fc", // Purple
  "#f43f5e", // Rose Red
  "#facc15", // Yellow
  "#2dd4bf", // Teal
  "#818cf8", // Indigo
  "#fb7185", // Coral Pink
  "#a3e635", // Lime
  "#22d3ee", // Cyan
  "#f59e0b", // Amber
  "#e879f9", // Fuchsia
  "#94a3b8", // Cool Silver
];

const TABS = [
  { id: "odds", label: "Moneyline & Win Odds" },
  { id: "stats", label: "Player Stats & PPG Trends" },
  { id: "h2h", label: "Head-to-Head Matchups" },
  { id: "games", label: "Game-by-Game Scores" },
];

function formatSigned(value, digits = 1) {
  return `${value >= 0 ? "+" : ""}${value.toFixed(digits)}`;
}

async function fetchMinuteCachedCsv(baseUrl) {
  const separator = baseUrl.includes("?") ? "&" : "?";
  const url = `${baseUrl}${separator}t=${Math.floor(Date.now() / 60000)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

function getMostImproved(playerStats) {
  return [...playerStats]
    .filter((p) => p.lastGameDelta !== null)
    .sort((a, b) => b.lastGameDelta - a.lastGameDelta)[0];
}

function buildReceiptText({ latestCol, playerStats, mostImproved, odds }) {
  if (playerStats.length === 0) return "";

  const latestPerformers = latestCol
    ? playerStats
        .map((p) => ({ name: p.name, ppg: p.weeklyPpg[latestCol.idx] }))
        .filter((p) => p.ppg !== null)
        .sort((a, b) => b.ppg - a.ppg)
    : [];

  const topGun = latestPerformers[0];
  const woodenSpoon =
    latestPerformers.length > 1 ? latestPerformers[latestPerformers.length - 1] : null;

  const lines = [
    `📊 LEAGUE RECEIPT (${latestCol ? latestCol.date : "Latest"} Recap)`,
    `━━━━━━━━━━━━━━━━━`,
  ];

  if (topGun) {
    lines.push(`🏆 Top Gun: ${topGun.name} (${topGun.ppg.toFixed(1)} PPG)`);
  }
  if (woodenSpoon) {
    lines.push(`🥄 Wooden Spoon: ${woodenSpoon.name} (${woodenSpoon.ppg.toFixed(1)} PPG)`);
  }
  if (mostImproved) {
    lines.push(
      `📈 Most Improved: ${mostImproved.name} (${formatSigned(mostImproved.lastGameDelta)})`
    );
  }

  if (odds.length > 0) {
    lines.push("", "🎲 NEXT WEEK LINES (Top-2 / Outright)");
    odds.forEach((o) => {
      lines.push(`• ${o.name}: ${o.groupStyleMl}  (${o.houseOutrightMl})`);
    });
  }

  if (typeof window !== "undefined") {
    lines.push("", `Full board: ${window.location.href}`);
  }

  return lines.join("\n");
}

async function copyOrShareText(text) {
  // 1. Modern Clipboard API
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return "copied";
    }
  } catch {
    // Fall through to iOS WebKit fallback
  }

  // 2. Synchronous textarea fallback (reliable on iOS Chrome / Safari)
  try {
    const textArea = document.createElement("textarea");
    textArea.value = text;
    textArea.setAttribute("readonly", "");
    Object.assign(textArea.style, {
      position: "fixed",
      top: "0",
      left: "0",
      opacity: "0",
    });
    document.body.appendChild(textArea);

    textArea.focus();
    textArea.select();
    textArea.setSelectionRange(0, text.length);

    const copied = document.execCommand("copy");
    document.body.removeChild(textArea);
    if (copied) return "copied";
  } catch {
    // Fall through to native share
  }

  // 3. Native share sheet fallback
  try {
    if (navigator.share) {
      await navigator.share({ title: "League Receipt", text });
      return "shared";
    }
  } catch {
    // User canceled share or unsupported
  }

  return "fallback";
}

export default function BowlingDashboard() {
  const [csvText, setCsvText] = useState(FALLBACK_CSV);
  const [gamesCsvText, setGamesCsvText] = useState(FALLBACK_GAMES_CSV);
  const [dataSource, setDataSource] = useState("Sample Data");
  const [loading, setLoading] = useState(Boolean(SHEET_CSV_URL));
  const [fetchError, setFetchError] = useState("");
  const [dataVersion, setDataVersion] = useState(0);

  const [activeMap, setActiveMap] = useState({});
  const [recencyWeight, setRecencyWeight] = useState(40);
  const [houseVig, setHouseVig] = useState(5);
  const [activeTab, setActiveTab] = useState("odds");
  const [hiddenLines, setHiddenLines] = useState({});
  const [hiddenGameLines, setHiddenGameLines] = useState({});
  const [copiedState, setCopiedState] = useState("idle"); // idle | copied | shared
  const [showReceiptPreview, setShowReceiptPreview] = useState(false);

  const [unlocked, setUnlocked] = useState(
    () => !PASSCODE || localStorage.getItem("ld_unlocked") === PASSCODE
  );
  const [passInput, setPassInput] = useState("");
  const [passError, setPassError] = useState(false);
  
  useEffect(() => {
    if (!SHEET_CSV_URL) return;
    let cancelled = false;
    setLoading(true);

    fetchMinuteCachedCsv(SHEET_CSV_URL)
      .then((text) => {
        if (cancelled) return;
        setCsvText(text);
        setDataSource("Live Data");
        setFetchError("");
        setDataVersion((v) => v + 1);
      })
      .catch((err) => {
        if (!cancelled) {
          setFetchError(`Could not fetch live sheet (${err.message}); showing cached sample data.`);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!GAMES_CSV_URL) return;
    let cancelled = false;

    fetchMinuteCachedCsv(GAMES_CSV_URL)
      .then((text) => {
        if (!cancelled) setGamesCsvText(text);
      })
      .catch(() => {
        // Keep cached fallback game log on fetch error
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const { parsed, parseError } = useMemo(() => {
    try {
      return { parsed: parseScoresCsv(csvText), parseError: "" };
    } catch (err) {
      return { parsed: null, parseError: err.message };
    }
  }, [csvText]);

  const parsedGameLog = useMemo(() => {
    try {
      return parseGameLogCsv(gamesCsvText);
    } catch {
      return null;
    }
  }, [gamesCsvText]);

  const playerStats = useMemo(
    () => (parsed ? computePlayerStats(parsed, recencyWeight / 100) : []),
    [parsed, recencyWeight]
  );

  const gameByGameStats = useMemo(
    () => (parsedGameLog ? computeGameByGameStats(parsedGameLog) : []),
    [parsedGameLog]
  );

  // Replace the old activeMap useEffect with this one:
  useEffect(() => {
    if (playerStats.length === 0) return;
    setActiveMap(
      Object.fromEntries(playerStats.map((p) => [p.name, p.defaultActive]))
    );
  }, [dataVersion, parsed]);

  const activePlayers = useMemo(
    () => playerStats.filter((p) => activeMap[p.name]),
    [playerStats, activeMap]
  );

  const simResult = useMemo(
    () => runMonteCarlo(activePlayers, 100000, houseVig / 100),
    [activePlayers, houseVig]
  );

  const validDateCols = useMemo(() => {
    if (!parsed) return [];
    return parsed.dates
      .map((date, idx) => ({ date, idx }))
      .filter((col) => parsed.games[col.idx] !== null);
  }, [parsed]);

  const mostImproved = useMemo(() => getMostImproved(playerStats), [playerStats]);

  const receiptText = useMemo(
    () =>
      buildReceiptText({
        latestCol: validDateCols[validDateCols.length - 1],
        playerStats,
        mostImproved,
        odds: simResult.odds,
      }),
    [validDateCols, playerStats, mostImproved, simResult.odds]
  );

  const handleShareReceipt = async () => {
    if (!receiptText) return;
    const outcome = await copyOrShareText(receiptText);
    if (outcome === "fallback") {
      setShowReceiptPreview(true);
      return;
    }
    setCopiedState(outcome);
    setTimeout(() => setCopiedState("idle"), 2500);
  };

  const handleUnlock = (e) => {
    e.preventDefault();
    if (passInput.trim() === PASSCODE) {
      localStorage.setItem("ld_unlocked", PASSCODE);
      setUnlocked(true);
      setPassError(false);
    } else {
      setPassError(true);
    }
  };

  if (!unlocked) {
    return (
      <PasscodeGate
        passInput={passInput}
        passError={passError}
        onChange={setPassInput}
        onSubmit={handleUnlock}
      />
    );
  }

  const error = fetchError || parseError;
  if (!parsed) {
    return <div className="ld-container">Error loading data: {error}</div>;
  }

  const sortedByPpg = [...playerStats].sort((a, b) => b.overallPpg - a.overallPpg);
  const seasonLeader = sortedByPpg[0];
  const nextWeekFav = simResult.odds[0];
  const highestVol = [...playerStats].sort((a, b) => b.volatility - a.volatility)[0];

  const shareLabel =
    copiedState === "copied"
      ? "✓ Copied Recap!"
      : copiedState === "shared"
      ? "✓ Shared!"
      : "📋 Copy Weekly Receipt";

  const ppgSeries = playerStats.map((p) => ({
    name: p.name,
    points: validDateCols
      .map((col, xIndex) => {
        const val = p.weeklyPpg[col.idx];
        return val !== null
          ? {
              xIndex,
              val,
              key: col.date,
              tooltip: `${p.name} (${col.date}): ${val.toFixed(1)} PPG`,
            }
          : null;
      })
      .filter(Boolean),
  }));

  const gameSeries = parsedGameLog
    ? parsedGameLog.players.map((name) => ({
        name,
        points: parsedGameLog.entries
          .map((entry, xIndex) => {
            const val = entry.scores[name];
            return val !== null
              ? {
                  xIndex,
                  val,
                  key: entry.shortLabel,
                  tooltip: `${name} (${entry.shortLabel}): ${val}`,
                }
              : null;
          })
          .filter(Boolean),
      }))
    : [];

  const gameDateMarkers = parsedGameLog
    ? parsedGameLog.entries
        .map((e, xIndex) => ({ label: e.date, xIndex }))
        .filter((item, idx, arr) => idx === 0 || item.label !== arr[idx - 1].label)
    : [];

  return (
    <div className="ld-container">
      <header className="ld-header">
        <div>
          <h1>BC Bowling League Analytics</h1>
          <p className="ld-subtitle">
            Normalized Points Per Game (PPG) &amp; Monte Carlo Odds Simulator
          </p>
        </div>

        <div className="ld-header-actions">
          <button
            type="button"
            className={`ld-share-btn ${copiedState !== "idle" ? "copied" : ""}`}
            onClick={handleShareReceipt}
          >
            {shareLabel}
          </button>
          <button
            type="button"
            className="ld-preview-toggle"
            onClick={() => setShowReceiptPreview((prev) => !prev)}
            title="Preview text receipt"
          >
            {showReceiptPreview ? "Hide" : "Preview"}
          </button>
          <span className={`ld-badge ${dataSource.includes("Live") ? "live" : ""}`}>
            {loading ? "Syncing..." : dataSource}
          </span>
        </div>
      </header>

      {showReceiptPreview && (
        <div className="ld-receipt-box">
          <div className="ld-receipt-header">
            <span>Group-Chat Receipt Preview</span>
            <button
              type="button"
              className="ld-receipt-copy-mini"
              onClick={handleShareReceipt}
            >
              {copiedState === "copied" ? "Copied!" : "Copy Text"}
            </button>
          </div>
          <pre className="ld-receipt-pre">{receiptText}</pre>
        </div>
      )}

      {error && <div className="ld-alert">{error}</div>}

      <section className="ld-controls">
        <div className="ld-control-group">
          <label className="ld-label">Active Roster for Next Week</label>
          <div className="ld-pills">
            {playerStats.map((p) => (
              <button
                key={p.name}
                type="button"
                className={`ld-pill ${activeMap[p.name] ? "active" : ""}`}
                onClick={() =>
                  setActiveMap((prev) => ({ ...prev, [p.name]: !prev[p.name] }))
                }
              >
                {p.name}
              </button>
            ))}
          </div>
        </div>

        <div className="ld-sliders">
          <div className="ld-slider-box">
            <label className="ld-label">
              Recent Form Weight: <strong>{recencyWeight}%</strong>
            </label>
            <input
              type="range"
              min="0"
              max="80"
              step="5"
              value={recencyWeight}
              onChange={(e) => setRecencyWeight(Number(e.target.value))}
            />
          </div>
          <div className="ld-slider-box">
            <label className="ld-label">
              House Hold / Vig: <strong>{houseVig}%</strong>
            </label>
            <input
              type="range"
              min="0"
              max="60"
              step="5"
              value={houseVig}
              onChange={(e) => setHouseVig(Number(e.target.value))}
            />
          </div>
        </div>
      </section>

      <section className="ld-kpis">
        <div className="ld-kpi-card">
          <span className="ld-kpi-title">Season PPG Leader</span>
          <span className="ld-kpi-value">{seasonLeader?.name}</span>
          <span className="ld-kpi-sub">{seasonLeader?.overallPpg.toFixed(1)} PPG</span>
        </div>
        <div className="ld-kpi-card">
          <span className="ld-kpi-title">Next-Week Favorite</span>
          <span className="ld-kpi-value">{nextWeekFav?.name || "—"}</span>
          <span className="ld-kpi-sub">
            {nextWeekFav
              ? `${nextWeekFav.winProbPct.toFixed(1)}% Win (${nextWeekFav.groupStyleMl})`
              : "Select 2+ players"}
          </span>
        </div>
        <div className="ld-kpi-card">
          <span className="ld-kpi-title">
            Most Improved ({mostImproved?.lastGameDate || "Last Slate"})
          </span>
          <span className="ld-kpi-value">{mostImproved?.name || "—"}</span>
          <span className="ld-kpi-sub">
            {mostImproved
              ? `${formatSigned(mostImproved.lastGameDelta)} PPG vs. prior (${mostImproved.lastGamePpg.toFixed(1)})`
              : "N/A"}
          </span>
        </div>
        <div className="ld-kpi-card">
          <span className="ld-kpi-title">Highest Volatility</span>
          <span className="ld-kpi-value">{highestVol?.name}</span>
          <span className="ld-kpi-sub">±{highestVol?.volatility.toFixed(1)} SD</span>
        </div>
      </section>

      <nav className="ld-tabs">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            className={activeTab === tab.id ? "active" : ""}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      {activeTab === "odds" && (
        <div className="ld-grid-2">
          <div className="ld-card">
            <div className="ld-card-head">
              <h2>Next-Week Moneyline Board</h2>
              <span className="ld-mobile-hint">Swipe →</span>
            </div>
            {activePlayers.length < 2 ? (
              <p className="ld-muted">Toggle at least 2 players above to generate odds.</p>
            ) : (
              <div className="ld-table-wrap">
                <table className="ld-table">
                  <thead>
                    <tr>
                      <th className="ld-sticky-col">Player</th>
                      <th>Proj PPG</th>
                      <th>SD</th>
                      <th>Win #1</th>
                      <th>Top-2</th>
                      <th>Win ML</th>
                      <th>Top-2 Line</th>
                    </tr>
                  </thead>
                  <tbody>
                    {simResult.odds.map((row) => (
                      <tr key={row.name}>
                        <td className="ld-bold ld-sticky-col">{row.name}</td>
                        <td>{row.projPpg.toFixed(1)}</td>
                        <td>±{row.volatility.toFixed(1)}</td>
                        <td>{row.winProbPct.toFixed(1)}%</td>
                        <td>{row.top2ProbPct.toFixed(1)}%</td>
                        <td className="ld-accent">{row.houseOutrightMl}</td>
                        <td className="ld-bold">{row.groupStyleMl}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="ld-card">
            <h2>Simulated Finish Probabilities</h2>
            <div className="ld-bars">
              {simResult.odds.map((row) => (
                <div key={row.name} className="ld-bar-row">
                  <div className="ld-bar-header">
                    <span className="ld-bold">{row.name}</span>
                    <span className="ld-muted">
                      Win: {row.winProbPct.toFixed(1)}% | Top-2: {row.top2ProbPct.toFixed(1)}%
                    </span>
                  </div>
                  <div className="ld-bar-track">
                    <div
                      className="ld-bar-fill top2"
                      style={{ width: `${Math.min(100, row.top2ProbPct)}%` }}
                      title={`Top-2: ${row.top2ProbPct.toFixed(1)}%`}
                    />
                    <div
                      className="ld-bar-fill win1"
                      style={{ width: `${Math.min(100, row.winProbPct)}%` }}
                      title={`Outright Win: ${row.winProbPct.toFixed(1)}%`}
                    />
                  </div>
                </div>
              ))}
              <div className="ld-legend">
                <span>
                  <i className="dot win1" /> Outright #1 Win %
                </span>
                <span>
                  <i className="dot top2" /> Top-2 Finish %
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {activeTab === "stats" && (
        <div className="ld-stack">
          <div className="ld-card">
            <div className="ld-card-head">
              <h2>Weekly Points Per Game (PPG) Trajectory</h2>
              <span className="ld-muted">Click a player name to toggle line &amp; rescale</span>
            </div>
            <TrendLineChart
              series={ppgSeries}
              totalX={validDateCols.length}
              xTicks={validDateCols.map((col, xIndex) => ({ label: col.date, xIndex }))}
              hiddenLines={hiddenLines}
              onToggleLine={(name) =>
                setHiddenLines((prev) => ({ ...prev, [name]: !prev[name] }))
              }
              defaultDomain={[60, 120]}
              getStep={(span) => (span <= 25 ? 5 : 10)}
              minSpan={10}
              bottomPad={35}
              xLabelAnchor="middle"
              xLabelYOffset={10}
              xLabelFontSize={11}
              strokeWidth={2.5}
              pointRadius={4.5}
            />
          </div>

          <div className="ld-card">
            <h2>Normalized Season Standings</h2>
            <div className="ld-table-wrap">
              <table className="ld-table">
                <thead>
                  <tr>
                    <th className="ld-sticky-col">Player</th>
                    <th>Weeks</th>
                    <th>Games</th>
                    <th>Total Pts</th>
                    <th>Overall PPG</th>
                    <th>Last-Game Diff</th>
                    <th>Min–Max PPG</th>
                    <th>#1 Finishes</th>
                    <th>Avg Rank</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedByPpg.map((p) => (
                    <tr key={p.name}>
                      <td className="ld-bold ld-sticky-col">{p.name}</td>
                      <td>{p.weeks}</td>
                      <td>{p.games}</td>
                      <td>{p.totalPts.toLocaleString()}</td>
                      <td className="ld-bold">{p.overallPpg.toFixed(1)}</td>
                      <td
                        className={
                          p.lastGameDelta === null
                            ? "ld-muted"
                            : p.lastGameDelta >= 0
                            ? "ld-pos"
                            : "ld-neg"
                        }
                      >
                        {p.lastGameDelta === null ? "—" : formatSigned(p.lastGameDelta)}
                      </td>
                      <td>
                        {p.minPpg.toFixed(1)} – {p.maxPpg.toFixed(1)}
                      </td>
                      <td>{p.weeklyWins}</td>
                      <td>{p.avgRank.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {activeTab === "h2h" && (
        <div className="ld-card">
          <h2>Head-to-Head Matchups (Row Player vs. Column Player)</h2>
          <p className="ld-muted" style={{ marginBottom: "1rem" }}>
            Each cell shows the row player&apos;s simulated win probability and 1v1 moneyline
            (including standard 4.5% vig).
          </p>
          <div className="ld-table-wrap">
            <table className="ld-table ld-matrix">
              <thead>
                <tr>
                  <th className="ld-sticky-col">Player</th>
                  {simResult.odds.map((p) => (
                    <th key={p.name}>{p.name}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {simResult.odds.map((rowP, i) => (
                  <tr key={rowP.name}>
                    <td className="ld-bold ld-sticky-col">{rowP.name}</td>
                    {simResult.odds.map((colP, j) => {
                      if (i === j) return <td key={colP.name} className="ld-diag">—</td>;
                      const prob = simResult.h2hProb[i][j];
                      const ml = simResult.h2hMl[i][j];
                      const bgAlpha = Math.abs(prob - 50) / 100;
                      const bgColor =
                        prob >= 50
                          ? `rgba(228, 228, 231, ${0.08 + bgAlpha * 0.45})`
                          : `rgba(220, 38, 38, ${0.12 + bgAlpha * 0.55})`;
                      return (
                        <td key={colP.name} style={{ backgroundColor: bgColor }}>
                          <div className="ld-bold">{ml}</div>
                          <div className="ld-small">{prob.toFixed(0)}%</div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === "games" && parsedGameLog && (
        <div className="ld-stack">
          <div className="ld-card">
            <div className="ld-card-head">
              <h2>Individual Game Scores</h2>
              <span className="ld-muted">Click a player name to toggle line &amp; rescale</span>
            </div>
            <TrendLineChart
              series={gameSeries}
              totalX={parsedGameLog.entries.length}
              xTicks={gameDateMarkers}
              showVerticalXGrid
              hiddenLines={hiddenGameLines}
              onToggleLine={(name) =>
                setHiddenGameLines((prev) => ({ ...prev, [name]: !prev[name] }))
              }
              defaultDomain={[40, 170]}
              getStep={(span) => (span <= 40 ? 10 : 20)}
              minSpan={0}
              bottomPad={40}
              xLabelAnchor="start"
              xLabelYOffset={12}
              xLabelFontSize={10}
              strokeWidth={2.2}
              pointRadius={4}
            />
          </div>

          <div className="ld-card">
            <div className="ld-card-head">
              <h2>Game-Level Breakdown &amp; Fatigue Splits</h2>
              <span className="ld-mobile-hint">Swipe →</span>
            </div>
            <div className="ld-table-wrap">
              <table className="ld-table">
                <thead>
                  <tr>
                    <th className="ld-sticky-col">Player</th>
                    <th>Games</th>
                    <th>Avg</th>
                    <th>Median</th>
                    <th>Game SD</th>
                    <th>High</th>
                    <th>Low</th>
                    <th>100+ Rate</th>
                    <th>Last 5</th>
                    <th>G1</th>
                    <th>G2</th>
                    <th>G3</th>
                    <th>G4+</th>
                  </tr>
                </thead>
                <tbody>
                  {gameByGameStats.map((p) => (
                    <tr key={p.name}>
                      <td className="ld-bold ld-sticky-col">{p.name}</td>
                      <td>{p.gamesPlayed}</td>
                      <td className="ld-bold">{p.avg.toFixed(1)}</td>
                      <td>{p.median.toFixed(1)}</td>
                      <td>±{p.stdDev.toFixed(1)}</td>
                      <td className="ld-pos" title={p.highLabel}>
                        {p.high}
                      </td>
                      <td className="ld-neg" title={p.lowLabel}>
                        {p.low}
                      </td>
                      <td>
                        {p.centuryPct.toFixed(0)}% ({p.centuryCount})
                      </td>
                      <td>{p.last5Avg.toFixed(1)}</td>
                      <td>{p.g1Avg !== null ? p.g1Avg.toFixed(1) : "—"}</td>
                      <td>{p.g2Avg !== null ? p.g2Avg.toFixed(1) : "—"}</td>
                      <td>{p.g3Avg !== null ? p.g3Avg.toFixed(1) : "—"}</td>
                      <td>{p.g4PlusAvg !== null ? p.g4PlusAvg.toFixed(1) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function PasscodeGate({ passInput, passError, onChange, onSubmit }) {
  return (
    <div className="ld-container" style={{ maxWidth: "420px", marginTop: "4rem" }}>
      <div className="ld-card">
        <h2>Bowling Stats — Restricted</h2>
        <p className="ld-muted" style={{ marginBottom: "1rem" }}>
          Enter the super secret passcode to view standings and analysis.
        </p>
        <form onSubmit={onSubmit} style={{ display: "flex", gap: "0.5rem" }}>
          <input
            type="password"
            value={passInput}
            onChange={(e) => onChange(e.target.value)}
            placeholder="Passcode"
            style={{
              flex: 1,
              padding: "0.55rem 0.75rem",
              borderRadius: "8px",
              border: "1px solid #3f3f46",
              background: "#27272a",
              color: "#fafafa",
            }}
          />
          <button type="submit" className="ld-share-btn">
            Unlock
          </button>
        </form>
        {passError && (
          <p className="ld-neg" style={{ marginTop: "0.6rem", fontSize: "0.85rem" }}>
            Wrong passcode. Try again.
          </p>
        )}
      </div>
    </div>
  );
}

function TrendLineChart({
  series,
  totalX,
  xTicks,
  showVerticalXGrid = false,
  hiddenLines,
  onToggleLine,
  defaultDomain,
  getStep,
  minSpan,
  bottomPad,
  xLabelAnchor,
  xLabelYOffset,
  xLabelFontSize,
  strokeWidth,
  pointRadius,
}) {
  const width = 820;
  const height = 290;
  const pad = { top: 20, right: 25, bottom: bottomPad, left: 45 };

  const visibleSeries = series.filter((s) => !hiddenLines[s.name]);
  const visibleVals = visibleSeries.flatMap((s) => s.points.map((pt) => pt.val));
  const activeVals =
    visibleVals.length > 0 ? visibleVals : series.flatMap((s) => s.points.map((pt) => pt.val));

  const rawMin = activeVals.length > 0 ? Math.min(...activeVals) : defaultDomain[0];
  const rawMax = activeVals.length > 0 ? Math.max(...activeVals) : defaultDomain[1];
  const step = getStep(Math.max(minSpan, rawMax - rawMin));

  const minY = Math.floor((rawMin - step * 0.5) / step) * step;
  const maxY = Math.ceil((rawMax + step * 0.5) / step) * step;

  const xScale = (i) =>
    pad.left + (i / Math.max(1, totalX - 1)) * (width - pad.left - pad.right);
  const yScale = (val) =>
    pad.top + ((maxY - val) / Math.max(1, maxY - minY)) * (height - pad.top - pad.bottom);

  const yTicks = [];
  for (let v = minY; v <= maxY; v += step) yTicks.push(v);

  return (
    <div>
      <div className="ld-chart-legend">
        {series.map((s, idx) => {
          const color = PALETTE[idx % PALETTE.length];
          const hidden = Boolean(hiddenLines[s.name]);
          return (
            <button
              key={s.name}
              type="button"
              className={`ld-legend-btn ${hidden ? "off" : ""}`}
              onClick={() => onToggleLine(s.name)}
            >
              <span className="ld-swatch" style={{ backgroundColor: color }} />
              {s.name}
            </button>
          );
        })}
      </div>

      <svg viewBox={`0 0 ${width} ${height}`} className="ld-svg">
        {yTicks.map((tick) => (
          <g key={tick}>
            <line
              x1={pad.left}
              x2={width - pad.right}
              y1={yScale(tick)}
              y2={yScale(tick)}
              stroke="#27272a"
              strokeDasharray="3 3"
            />
            <text
              x={pad.left - 8}
              y={yScale(tick) + 4}
              textAnchor="end"
              fill="#a1a1aa"
              fontSize="11"
            >
              {tick}
            </text>
          </g>
        ))}

        {xTicks.map((tick) => (
          <g key={`${tick.label}-${tick.xIndex}`}>
            {showVerticalXGrid && (
              <line
                x1={xScale(tick.xIndex)}
                x2={xScale(tick.xIndex)}
                y1={pad.top}
                y2={height - pad.bottom}
                stroke="#27272a"
                strokeWidth="1"
              />
            )}
            <text
              x={xScale(tick.xIndex)}
              y={height - xLabelYOffset}
              textAnchor={xLabelAnchor}
              fill="#a1a1aa"
              fontSize={xLabelFontSize}
            >
              {tick.label}
            </text>
          </g>
        ))}

        {series.map((s, idx) => {
          if (hiddenLines[s.name]) return null;
          const color = PALETTE[idx % PALETTE.length];
          const pathD = s.points
            .map(
              (pt, i) =>
                `${i === 0 ? "M" : "L"} ${xScale(pt.xIndex).toFixed(1)} ${yScale(pt.val).toFixed(1)}`
            )
            .join(" ");

          return (
            <g key={s.name}>
              <path
                d={pathD}
                fill="none"
                stroke={color}
                strokeWidth={strokeWidth}
                strokeOpacity="0.65"
                strokeDasharray="4 3"
              />
              {s.points.map((pt) => (
                <circle
                  key={pt.key}
                  cx={xScale(pt.xIndex)}
                  cy={yScale(pt.val)}
                  r={pointRadius}
                  fill={color}
                >
                  <title>{pt.tooltip}</title>
                </circle>
              ))}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
