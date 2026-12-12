import React, { useEffect, useMemo, useState } from "react";
import {
  FALLBACK_CSV,
  parseScoresCsv,
  computePlayerStats,
  runMonteCarlo,
} from "../utils/bowlingEngine";
import "./bowlingDashboard.css";

// Replace this with your "File > Share > Publish to web > CSV" Google Sheets link:
const SHEET_CSV_URL = import.meta.env.VITE_BOWLING_STATS_SHEET_URL || "";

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

export default function BowlingDashboard() {
  const [csvText, setCsvText] = useState(FALLBACK_CSV);
  const [dataSource, setDataSource] = useState("Sample Data");
  const [loading, setLoading] = useState(Boolean(SHEET_CSV_URL));
  const [error, setError] = useState("");

  const [activeMap, setActiveMap] = useState({});
  const [recencyWeight, setRecencyWeight] = useState(40);
  const [houseVig, setHouseVig] = useState(5);
  const [activeTab, setActiveTab] = useState("odds");
  const [hiddenLines, setHiddenLines] = useState({});
  const [copiedState, setCopiedState] = useState("idle"); // idle | copied | shared
  const [showReceiptPreview, setShowReceiptPreview] = useState(false);

  useEffect(() => {
    if (!SHEET_CSV_URL) return;
    let cancelled = false;
    setLoading(true);
    const url = `${SHEET_CSV_URL}${SHEET_CSV_URL.includes("?") ? "&" : "?"}t=${Math.floor(
      Date.now() / 60000
    )}`;
    fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.text();
      })
      .then((text) => {
        if (!cancelled) {
          setCsvText(text);
          setDataSource("Live Data");
          setError("");
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(`Could not fetch live sheet (${err.message}); showing cached sample data.`);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const parsed = useMemo(() => {
    try {
      return parseScoresCsv(csvText);
    } catch (e) {
      setError(e.message);
      return null;
    }
  }, [csvText]);

  const playerStats = useMemo(() => {
    if (!parsed) return [];
    return computePlayerStats(parsed, recencyWeight / 100);
  }, [parsed, recencyWeight]);

  useEffect(() => {
    if (playerStats.length === 0) return;
    setActiveMap((prev) => {
      const next = { ...prev };
      playerStats.forEach((p) => {
        if (next[p.name] === undefined) {
          next[p.name] = p.defaultActive;
        }
      });
      return next;
    });
  }, [playerStats]);

  const activePlayers = useMemo(
    () => playerStats.filter((p) => activeMap[p.name]),
    [playerStats, activeMap]
  );

  const simResult = useMemo(
    () => runMonteCarlo(activePlayers, 100000, houseVig / 100),
    [activePlayers, houseVig]
  );

  // Build formatted group-chat receipt text from latest slate + next-week lines
  const receiptText = useMemo(() => {
    if (!parsed || playerStats.length === 0) return "";

    const validCols = parsed.dates
      .map((d, idx) => ({ date: d, idx }))
      .filter((x) => parsed.games[x.idx] !== null);
    const latestCol = validCols[validCols.length - 1];

    const latestPerformers = latestCol
      ? playerStats
          .map((p) => ({
            name: p.name,
            ppg: p.weeklyPpg[latestCol.idx],
          }))
          .filter((x) => x.ppg !== null)
          .sort((a, b) => b.ppg - a.ppg)
      : [];

    const topGun = latestPerformers[0];
    const woodenSpoon =
      latestPerformers.length > 1 ? latestPerformers[latestPerformers.length - 1] : null;
    const mostImp = [...playerStats]
      .filter((p) => p.lastGameDelta !== null)
      .sort((a, b) => b.lastGameDelta - a.lastGameDelta)[0];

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
    if (mostImp) {
      const sign = mostImp.lastGameDelta >= 0 ? "+" : "";
      lines.push(
        `📈 Most Improved: ${mostImp.name} (${sign}${mostImp.lastGameDelta.toFixed(1)})`
      );
    }

    if (simResult.odds.length > 0) {
      lines.push(``);
      lines.push(`🎲 NEXT WEEK LINES (Top-2 / Outright)`);
      simResult.odds.forEach((o) => {
        lines.push(`• ${o.name}: ${o.groupStyleMl}  (${o.houseOutrightMl})`);
      });
    }

    if (typeof window !== "undefined") {
      lines.push(``);
      lines.push(`Full board: ${window.location.href}`);
    }

    return lines.join("\n");
  }, [parsed, playerStats, simResult]);

    const handleShareReceipt = async () => {
    if (!receiptText) return;

    // 1. Try modern Clipboard API first
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(receiptText);
        setCopiedState("copied");
        setTimeout(() => setCopiedState("idle"), 2500);
        return;
      }
    } catch {
      // Fall through to iOS WebKit fallback
    }

    // 2. Synchronous textarea fallback (reliable on iOS Chrome / Safari)
    try {
      const textArea = document.createElement("textarea");
      textArea.value = receiptText;
      textArea.setAttribute("readonly", "");
      textArea.style.position = "fixed";
      textArea.style.top = "0";
      textArea.style.left = "0";
      textArea.style.opacity = "0";
      document.body.appendChild(textArea);

      textArea.focus();
      textArea.select();
      textArea.setSelectionRange(0, receiptText.length); // Required for iOS

      const success = document.execCommand("copy");
      document.body.removeChild(textArea);

      if (success) {
        setCopiedState("copied");
        setTimeout(() => setCopiedState("idle"), 2500);
        return;
      }
    } catch {
      // Fall through to native share / preview
    }

    // 3. Final fallback: iOS Share Sheet or open preview box
    try {
      if (navigator.share) {
        await navigator.share({ title: "League Receipt", text: receiptText });
        setCopiedState("shared");
        setTimeout(() => setCopiedState("idle"), 2500);
        return;
      }
    } catch {
      // User canceled share or unsupported
    }

    setShowReceiptPreview(true);
  };


  const PASSCODE = import.meta.env.VITE_BOWLING_STATS_PASSCODE || "";
  const [unlocked, setUnlocked] = useState(() => {
    if (!PASSCODE) return true;
    return localStorage.getItem("ld_unlocked") === PASSCODE;
  });
  const [passInput, setPassInput] = useState("");
  const [passError, setPassError] = useState(false);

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

  // Password Protecting
  if (!unlocked) {
    return (
      <div className="ld-container" style={{ maxWidth: "420px", marginTop: "4rem" }}>
        <div className="ld-card">
          <h2>Bowling Stats — Restricted</h2>
          <p className="ld-muted" style={{ marginBottom: "1rem" }}>
            Enter the super secret passcode to view standings and analysis.
          </p>
          <form onSubmit={handleUnlock} style={{ display: "flex", gap: "0.5rem" }}>
            <input
              type="password"
              value={passInput}
              onChange={(e) => setPassInput(e.target.value)}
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


  if (!parsed) {
    return <div className="ld-container">Error loading data: {error}</div>;
  }

  const seasonLeader = [...playerStats].sort((a, b) => b.overallPpg - a.overallPpg)[0];
  const nextWeekFav = simResult.odds[0];
  const mostImproved = [...playerStats]
    .filter((p) => p.lastGameDelta !== null)
    .sort((a, b) => b.lastGameDelta - a.lastGameDelta)[0];
  const highestVol = [...playerStats].sort((a, b) => b.volatility - a.volatility)[0];

  const validDateCols = parsed.dates
    .map((d, idx) => ({ date: d, idx }))
    .filter((x) => parsed.games[x.idx] !== null);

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
            {copiedState === "copied"
              ? "✓ Copied Recap!"
              : copiedState === "shared"
              ? "✓ Shared!"
              : "📋 Copy Weekly Receipt"}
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

      {/* Interactive Controls Bar */}
      <section className="ld-controls">
        <div className="ld-control-group">
          <label className="ld-label">Active Roster for Next Week</label>
          <div className="ld-pills">
            {playerStats.map((p) => {
              const isOn = Boolean(activeMap[p.name]);
              return (
                <button
                  key={p.name}
                  type="button"
                  className={`ld-pill ${isOn ? "active" : ""}`}
                  onClick={() =>
                    setActiveMap((prev) => ({ ...prev, [p.name]: !prev[p.name] }))
                  }
                >
                  {p.name}
                </button>
              );
            })}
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

      {/* Top KPI Cards */}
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
              ? `${mostImproved.lastGameDelta >= 0 ? "+" : ""}${mostImproved.lastGameDelta.toFixed(
                  1
                )} PPG vs. prior (${mostImproved.lastGamePpg.toFixed(1)})`
              : "N/A"}
          </span>
        </div>
        <div className="ld-kpi-card">
          <span className="ld-kpi-title">Highest Volatility</span>
          <span className="ld-kpi-value">{highestVol?.name}</span>
          <span className="ld-kpi-sub">±{highestVol?.volatility.toFixed(1)} SD</span>
        </div>
      </section>

      {/* Navigation Tabs */}
      <nav className="ld-tabs">
        <button
          className={activeTab === "odds" ? "active" : ""}
          onClick={() => setActiveTab("odds")}
        >
          Moneyline &amp; Win Odds
        </button>
        <button
          className={activeTab === "stats" ? "active" : ""}
          onClick={() => setActiveTab("stats")}
        >
          Player Stats &amp; PPG Trends
        </button>
        <button
          className={activeTab === "h2h" ? "active" : ""}
          onClick={() => setActiveTab("h2h")}
        >
          Head-to-Head Matchups
        </button>
      </nav>

      {/* TAB 1: MONEYLINE BOARD */}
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

      {/* TAB 2: PLAYER STATS & PPG SVG CHART */}
      {activeTab === "stats" && (
        <div className="ld-stack">
          <div className="ld-card">
            <div className="ld-card-head">
              <h2>Weekly Points Per Game (PPG) Trajectory</h2>
              <span className="ld-muted">Click a player name to toggle line &amp; rescale</span>
            </div>
            <PpgTrendChart
              players={playerStats}
              validDateCols={validDateCols}
              hiddenLines={hiddenLines}
              onToggleLine={(name) =>
                setHiddenLines((prev) => ({ ...prev, [name]: !prev[name] }))
              }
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
                  {[...playerStats]
                    .sort((a, b) => b.overallPpg - a.overallPpg)
                    .map((p) => (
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
                          {p.lastGameDelta === null
                            ? "—"
                            : `${p.lastGameDelta >= 0 ? "+" : ""}${p.lastGameDelta.toFixed(1)}`}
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

      {/* TAB 3: HEAD-TO-HEAD MATRIX */}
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
    </div>
  );
}

function PpgTrendChart({ players, validDateCols, hiddenLines, onToggleLine }) {
  const width = 820;
  const height = 290;
  const pad = { top: 20, right: 25, bottom: 35, left: 45 };

  const visiblePlayers = players.filter((p) => !hiddenLines[p.name]);
  const visibleVals = visiblePlayers.flatMap((p) =>
    validDateCols.map((c) => p.weeklyPpg[c.idx]).filter((v) => v !== null)
  );

  const activeVals =
    visibleVals.length > 0
      ? visibleVals
      : players.flatMap((p) =>
          validDateCols.map((c) => p.weeklyPpg[c.idx]).filter((v) => v !== null)
        );

  const rawMin = activeVals.length > 0 ? Math.min(...activeVals) : 60;
  const rawMax = activeVals.length > 0 ? Math.max(...activeVals) : 120;
  const span = Math.max(10, rawMax - rawMin);
  const step = span <= 25 ? 5 : 10;

  const minY = Math.floor((rawMin - step * 0.5) / step) * step;
  const maxY = Math.ceil((rawMax + step * 0.5) / step) * step;

  const xScale = (i) =>
    pad.left + (i / Math.max(1, validDateCols.length - 1)) * (width - pad.left - pad.right);
  const yScale = (val) =>
    pad.top + ((maxY - val) / Math.max(1, maxY - minY)) * (height - pad.top - pad.bottom);

  const yTicks = [];
  for (let v = minY; v <= maxY; v += step) yTicks.push(v);

  return (
    <div>
      <div className="ld-chart-legend">
        {players.map((p, idx) => {
          const color = PALETTE[idx % PALETTE.length];
          const hidden = Boolean(hiddenLines[p.name]);
          return (
            <button
              key={p.name}
              type="button"
              className={`ld-legend-btn ${hidden ? "off" : ""}`}
              onClick={() => onToggleLine(p.name)}
            >
              <span className="ld-swatch" style={{ backgroundColor: color }} />
              {p.name}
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
            <text x={pad.left - 8} y={yScale(tick) + 4} textAnchor="end" fill="#a1a1aa" fontSize="11">
              {tick}
            </text>
          </g>
        ))}

        {validDateCols.map((col, i) => (
          <text
            key={col.date}
            x={xScale(i)}
            y={height - 10}
            textAnchor="middle"
            fill="#a1a1aa"
            fontSize="11"
          >
            {col.date}
          </text>
        ))}

        {players.map((p, idx) => {
          if (hiddenLines[p.name]) return null;
          const color = PALETTE[idx % PALETTE.length];
          const pts = validDateCols
            .map((col, i) => {
              const val = p.weeklyPpg[col.idx];
              return val !== null ? { x: xScale(i), y: yScale(val), val, date: col.date } : null;
            })
            .filter(Boolean);

          const pathD = pts
            .map((pt, i) => `${i === 0 ? "M" : "L"} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
            .join(" ");

          return (
            <g key={p.name}>
              <path d={pathD} fill="none" stroke={color} strokeWidth="2.5" />
              {pts.map((pt) => (
                <circle key={pt.date} cx={pt.x} cy={pt.y} r="4.5" fill={color}>
                  <title>{`${p.name} (${pt.date}): ${pt.val.toFixed(1)} PPG`}</title>
                </circle>
              ))}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
