// src/utils/leagueEngine.js

export const FALLBACK_CSV = `Date,Number of Games,Jake,Grant,Davis,Walker,Justin,Alec,Dane
13-Oct,5,576,514,428,475,395,351,533
20-Oct,6,526,594,576,696,,665,
27-Oct,5,560,438,504,615,502,453,
3-Nov,5,533,499,530,569,452,,512
10-Nov,4,411,353,445,436,274,298,`;

export function probToAmerican(prob, roundTo = 5) {
  if (!Number.isFinite(prob) || prob <= 0.001) return "+9999";
  if (prob >= 0.999) return "-9999";
  if (prob >= 0.5) {
    const raw = -(prob / (1 - prob)) * 100;
    const val = Math.round(raw / roundTo) * roundTo;
    return `${val}`;
  }
  const raw = ((1 - prob) / prob) * 100;
  const val = Math.round(raw / roundTo) * roundTo;
  return `+${val}`;
}

export function parseScoresCsv(csvText) {
  const lines = csvText
    .trim()
    .split(/\r?\n/)
    .map((line) => line.split(",").map((cell) => cell.trim()));

  if (lines.length < 2) {
    throw new Error("CSV must have a header row and at least one date row.");
  }

  const headers = lines[0];
  const gamesColIdx = headers.findIndex((h) => h.toLowerCase().includes("game"));
  if (gamesColIdx === -1) {
    throw new Error("Could not find a 'Number of Games' column in the header row.");
  }

  // Every column except Date (col 0) and Number of Games is a player
  const playerCols = [];
  headers.forEach((h, idx) => {
    if (idx !== 0 && idx !== gamesColIdx && h) {
      playerCols.push({ name: h, colIdx: idx });
    }
  });

  const dates = [];
  const games = [];
  const playerScoresMap = Object.fromEntries(playerCols.map((p) => [p.name, []]));

  for (let r = 1; r < lines.length; r++) {
    const row = lines[r];
    const dateLabel = row[0];
    if (!dateLabel) continue;

    dates.push(dateLabel);
    const gVal = parseFloat(row[gamesColIdx]);
    games.push(Number.isFinite(gVal) && gVal > 0 ? gVal : null);

    playerCols.forEach((p) => {
      const rawVal = parseFloat(row[p.colIdx]);
      playerScoresMap[p.name].push(Number.isFinite(rawVal) ? rawVal : null);
    });
  }

  const players = playerCols
    .map((p) => ({ name: p.name, scores: playerScoresMap[p.name] }))
    .filter((p) => p.scores.some((s) => s !== null));

  return { dates, games, players };
}

export function computePlayerStats(parsedData, recencyWeight = 0.4, decay = 0.75) {
  const { dates, games, players } = parsedData;

  const validDateIndices = games
    .map((g, idx) => (g !== null ? idx : -1))
    .filter((idx) => idx !== -1);
  const recentIndices = validDateIndices.slice(-2);
  const latestValidDateIdx = validDateIndices[validDateIndices.length - 1];

  // First pass: calculate weekly PPG and raw standard deviations
  const preliminary = players.map((p) => {
    const weeklyPpg = p.scores.map((s, idx) =>
      s !== null && games[idx] !== null ? s / games[idx] : null
    );
    const validPpg = weeklyPpg.filter((v) => v !== null);
    const meanPpg = validPpg.reduce((a, b) => a + b, 0) / validPpg.length;

    let rawStd = null;
    if (validPpg.length > 1) {
      const variance =
        validPpg.reduce((acc, v) => acc + Math.pow(v - meanPpg, 2), 0) / (validPpg.length - 1);
      rawStd = Math.sqrt(variance);
    }

    return { ...p, weeklyPpg, validPpg, meanPpg, rawStd };
  });

  const validStds = preliminary.map((p) => p.rawStd).filter((s) => s !== null);
  const priorStd =
    validStds.length > 0 ? validStds.reduce((a, b) => a + b, 0) / validStds.length : 11.5;

  // Weekly ranks per date
  const weeklyRanks = dates.map((_, dIdx) => {
    const activeScores = preliminary
      .map((p, pIdx) => ({ pIdx, val: p.weeklyPpg[dIdx] }))
      .filter((x) => x.val !== null)
      .sort((a, b) => b.val - a.val);

    const rankMap = {};
    activeScores.forEach((item, rankIdx) => {
      rankMap[item.pIdx] = rankIdx + 1;
    });
    return rankMap;
  });

  return preliminary.map((p, pIdx) => {
    let totalPts = 0;
    let totalGames = 0;
    p.scores.forEach((s, idx) => {
      if (s !== null && games[idx] !== null) {
        totalPts += s;
        totalGames += games[idx];
      }
    });

    const overallPpg = totalGames > 0 ? totalPts / totalGames : 0;

    // Recency-weighted PPG
    const weights = p.validPpg.map((_, i) => Math.pow(decay, p.validPpg.length - 1 - i));
    const weightSum = weights.reduce((a, b) => a + b, 0);
    const recencyPpg =
      p.validPpg.reduce((acc, val, i) => acc + val * weights[i], 0) / weightSum;

    const projPpg = (1 - recencyWeight) * p.meanPpg + recencyWeight * recencyPpg;
    const adjStd = p.rawStd !== null ? 0.7 * p.rawStd + 0.3 * priorStd : priorStd;

    const ranks = dates
      .map((_, dIdx) => weeklyRanks[dIdx][pIdx])
      .filter((r) => r !== undefined);
    const weeklyWins = ranks.filter((r) => r === 1).length;
    const avgRank = ranks.length > 0 ? ranks.reduce((a, b) => a + b, 0) / ranks.length : 0;

    // Last-game improvement: compare most recent active slate's PPG against prior season PPG
    let lastGameDelta = null;
    let lastGamePpg = null;
    if (
      latestValidDateIdx !== undefined &&
      p.weeklyPpg[latestValidDateIdx] !== null &&
      p.validPpg.length >= 2
    ) {
      lastGamePpg = p.weeklyPpg[latestValidDateIdx];
      const priorScores = p.scores.slice(0, latestValidDateIdx);
      let priorPts = 0;
      let priorGames = 0;
      priorScores.forEach((s, idx) => {
        if (s !== null && games[idx] !== null) {
          priorPts += s;
          priorGames += games[idx];
        }
      });
      if (priorGames > 0) {
        lastGameDelta = lastGamePpg - priorPts / priorGames;
      }
    }

    const defaultActive = recentIndices.some((dIdx) => p.scores[dIdx] !== null);

    return {
      name: p.name,
      defaultActive,
      weeks: p.validPpg.length,
      games: totalGames,
      totalPts,
      overallPpg,
      recencyPpg,
      projPpg,
      volatility: adjStd,
      minPpg: Math.min(...p.validPpg),
      maxPpg: Math.max(...p.validPpg),
      weeklyWins,
      avgRank,
      weeklyPpg: p.weeklyPpg,
      lastGamePpg,
      lastGameDelta,
    };
  });
}

// Deterministic seeded PRNG (Mulberry32) + Box-Muller normal generator
function createRng(seed = 42) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function runMonteCarlo(activePlayers, nSims = 100000, houseHold = 0.25) {
  const n = activePlayers.length;
  if (n < 2) return { odds: [], h2hProb: [], h2hMl: [] };

  const rng = createRng(42);
  const winCounts = new Uint32Array(n);
  const top2Counts = new Uint32Array(n);
  const h2hWins = Array.from({ length: n }, () => new Uint32Array(n));
  const scores = new Float64Array(n);

  for (let sim = 0; sim < nSims; sim++) {
    for (let i = 0; i < n; i += 2) {
      const u1 = Math.max(1e-12, rng());
      const u2 = rng();
      const mag = Math.sqrt(-2.0 * Math.log(u1));
      const z0 = mag * Math.cos(2.0 * Math.PI * u2);
      const z1 = mag * Math.sin(2.0 * Math.PI * u2);

      scores[i] = activePlayers[i].projPpg + activePlayers[i].volatility * z0;
      if (i + 1 < n) {
        scores[i + 1] = activePlayers[i + 1].projPpg + activePlayers[i + 1].volatility * z1;
      }
    }

    let firstIdx = 0;
    let secondIdx = -1;
    for (let i = 1; i < n; i++) {
      if (scores[i] > scores[firstIdx]) {
        secondIdx = firstIdx;
        firstIdx = i;
      } else if (secondIdx === -1 || scores[i] > scores[secondIdx]) {
        secondIdx = i;
      }
    }
    winCounts[firstIdx]++;
    top2Counts[firstIdx]++;
    if (secondIdx !== -1) top2Counts[secondIdx]++;

    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (scores[i] > scores[j]) {
          h2hWins[i][j]++;
        } else {
          h2hWins[j][i]++;
        }
      }
    }
  }

  const rawOdds = activePlayers.map((p, idx) => {
    const winProb = winCounts[idx] / nSims;
    const top2Prob = top2Counts[idx] / nSims;
    const houseWinProb = Math.min(0.99, Math.max(0.001, winProb * (1 + houseHold)));
    const houseTop2Prob = Math.min(0.99, Math.max(0.001, top2Prob * (1 + houseHold * 0.6)));

    return {
      origIdx: idx,
      name: p.name,
      projPpg: p.projPpg,
      volatility: p.volatility,
      winProbPct: winProb * 100,
      top2ProbPct: top2Prob * 100,
      fairOutrightMl: probToAmerican(winProb),
      houseOutrightMl: probToAmerican(houseWinProb),
      groupStyleMl: probToAmerican(houseTop2Prob),
    };
  });

  const sortedOdds = [...rawOdds].sort((a, b) => b.winProbPct - a.winProbPct);
  const order = sortedOdds.map((o) => o.origIdx);

  const h2hProb = order.map((i) =>
    order.map((j) => (i === j ? null : (h2hWins[i][j] / nSims) * 100))
  );
  const h2hMl = order.map((i) =>
    order.map((j) => {
      if (i === j) return "—";
      const pBeat = h2hWins[i][j] / nSims;
      const vigP = Math.min(0.99, Math.max(0.01, pBeat * 1.045));
      return probToAmerican(vigP);
    })
  );

  return { odds: sortedOdds, h2hProb, h2hMl };
}


export const FALLBACK_GAMES_CSV = `Metric,Game#,Jake,Grant,Davis,Walker,Justin,Alec,Dane,Ashley
13-Oct,1,101,112,81,82,74,50,110,0
,2,0,0,0,0,0,0,0,0
,3,108,122,124,105,84,62,114,0
,4,110,74,81,106,74,60,81,0
,5,0,0,0,0,0,0,0,0
20-Oct,1,88,107,96,96,67,93,0,0
,2,90,105,0,0,74,0,0,0
,3,88,86,90,93,65,143,0,0
,4,89,119,85,161,,116,0,0
,5,,,,,,,,0
,6,,,,,,,,0
27-Oct,1,119,93,92,103,83,103,0,0
,2,134,85,97,116,104,85,0,0
,3,80,106,96,118,118,92,0,0
,4,,,,,,,,0
,5,,,,,,,,0
3-Nov,1,0,0,0,0,0,0,0,0
,2,0,0,0,0,0,0,0,0
,3,0,0,0,0,0,0,0,0
,4,,,,,,,,
,5,101,102,105,114,84,0,116,0
10-Nov,1,127,81,100,124,61,98,0,0
,2,108,65,158,103,79,87,0,0
,3,128,120,137,139,73,62,0,0
,4,0,0,0,0,0,0,0,0`;

export function parseGameLogCsv(text) {
  const rawLines = text
    .trim()
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0);

  if (rawLines.length < 2) {
    throw new Error("Game log must have a header row and at least one game row.");
  }

  const delimiter = rawLines[0].includes("\t") ? "\t" : ",";
  const rows = rawLines.map((line) => line.split(delimiter).map((c) => c.trim()));
  const headers = rows[0];

  const gameColIdx = headers.findIndex((h) => h.toLowerCase().includes("game"));
  if (gameColIdx === -1) {
    throw new Error("Could not find a 'Game#' column in the game log header.");
  }

  const playerCols = [];
  headers.forEach((h, idx) => {
    if (idx !== 0 && idx !== gameColIdx && h) {
      playerCols.push({ name: h, colIdx: idx });
    }
  });

  const entries = [];
  let currentDate = "";

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (row[0]) currentDate = row[0];
    const gameNum = parseInt(row[gameColIdx], 10);
    if (!currentDate || !Number.isFinite(gameNum)) continue;

    const scores = {};
    let anyPlayed = false;
    playerCols.forEach((p) => {
      const val = parseFloat(row[p.colIdx]);
      if (Number.isFinite(val) && val > 0) {
        scores[p.name] = val;
        anyPlayed = true;
      } else {
        scores[p.name] = null;
      }
    });

    // Skip rows where nobody recorded a score (e.g., all 0s / blanks)
    if (!anyPlayed) continue;

    entries.push({
      id: `${currentDate}-G${gameNum}`,
      shortLabel: `${currentDate} #${gameNum}`,
      date: currentDate,
      gameNum,
      scores,
    });
  }

  const players = playerCols
    .map((p) => p.name)
    .filter((name) => entries.some((e) => e.scores[name] !== null));

  return { entries, players };
}

export function computeGameByGameStats(parsedLog) {
  const { entries, players } = parsedLog;

  return players
    .map((name) => {
      const played = entries
        .map((e) => ({ date: e.date, gameNum: e.gameNum, score: e.scores[name] }))
        .filter((x) => x.score !== null);

      const count = played.length;
      if (count === 0) return null;

      const vals = played.map((x) => x.score);
      const mean = vals.reduce((a, b) => a + b, 0) / count;
      const sorted = [...vals].sort((a, b) => a - b);
      const mid = Math.floor(count / 2);
      const median =
        count % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];

      const stdDev =
        count > 1
          ? Math.sqrt(vals.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / (count - 1))
          : 0;

      const highObj = played.reduce((best, cur) => (cur.score > best.score ? cur : best));
      const lowObj = played.reduce((best, cur) => (cur.score < best.score ? cur : best));

      // Average by game slot within a night (G1, G2, G3, G4+)
      const slotAvg = (predicate) => {
        const subset = played.filter(predicate).map((x) => x.score);
        return subset.length > 0
          ? subset.reduce((a, b) => a + b, 0) / subset.length
          : null;
      };

      // Last-5 vs prior games delta
      const last5 = vals.slice(-5);
      const last5Avg = last5.reduce((a, b) => a + b, 0) / last5.length;

      return {
        name,
        gamesPlayed: count,
        avg: mean,
        median,
        stdDev,
        high: highObj.score,
        highLabel: `${highObj.date} G${highObj.gameNum}`,
        low: lowObj.score,
        lowLabel: `${lowObj.date} G${lowObj.gameNum}`,
        g1Avg: slotAvg((x) => x.gameNum === 1),
        g2Avg: slotAvg((x) => x.gameNum === 2),
        g3Avg: slotAvg((x) => x.gameNum === 3),
        g4PlusAvg: slotAvg((x) => x.gameNum >= 4),
        centuryCount: vals.filter((v) => v >= 100).length,
        centuryPct: (vals.filter((v) => v >= 100).length / count) * 100,
        last5Avg,
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.avg - a.avg);
}
