import { useEffect, useRef, useState, useCallback } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { socket } from '../lib/socket';
import { getRound, getMyCartelas, getRounds, getCalledNumbers, getCartelaGridCached } from '../lib/api';
import { idbGet, idbPut } from '../lib/idb';
import { getJwtFromStorage } from '../lib/auth-storage';
import type {
  RoundDetail,
  NumberCalledPayload,
  RoundStartedPayload,
  RoundWonPayload,
  RoundBonusPayload,
  RoundVoidPayload,
  RoundCancelledPayload,
  PlayerJoinedPayload,
  WinRejectedPayload,
} from '../lib/api';
import { WIN_PATTERN_LABELS, WinPattern } from '@mada/shared';

const COLS = ['B', 'I', 'N', 'G', 'O'];
const COL_COLORS = [
  '#3b82f6', // B — deep blue
  '#8b5cf6', // I — purple
  '#22c55e', // N — green
  '#f59e0b', // G — amber
  '#ef4444', // O — red
];

type GamePhase = 'waiting' | 'active' | 'won' | 'void' | 'cancelled';

interface GameState {
  phase: GamePhase;
  calledNumbers: Set<number>;
  calledOrder: number[]; // ordered list for last-4 display
  lastCalled: number | null;
  playerCount: number;
  derash: number;
  winnerInfo: RoundWonPayload | null;
  bonusInfo: RoundBonusPayload | null;
  endMessage: string | null;
  winningPattern: WinPattern;
}

function getColIndex(n: number) {
  return Math.floor((n - 1) / 15);
}
function getColLabel(n: number) {
  return COLS[getColIndex(n)] ?? '';
}

export default function LiveGameScreen() {
  const { id: roundId } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const [round, setRound] = useState<RoundDetail | null>(null);
  const [myCartelas, setMyCartelas] = useState<Array<{ cartelaNumber: number; cartelaGrid: number[] }>>([]);
  const [cartelasLoaded, setCartelasLoaded] = useState(false);
  const [winnerCartelaGrid, setWinnerCartelaGrid] = useState<number[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [claimPending, setClaimPending] = useState(false);
  const [soundOn, setSoundOn] = useState(() => localStorage.getItem('soundOn') !== 'false');
  const [manualMode, setManualMode] = useState(false);
  const [manuallyMarked, setManuallyMarked] = useState<Set<number>>(new Set());
  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' && window.innerWidth < 768);
  // Keep a ref in sync so socket handlers always read the latest value
  const soundOnRef = useRef(soundOn);
  useEffect(() => {
    soundOnRef.current = soundOn;
  }, [soundOn]);

  // Handle responsive resize
  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth < 768);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Buffer NUMBER_CALLED events that arrive before the REST fetch completes
  // so they can be merged into the initial calledOrder without duplicates/gaps
  const pendingNumbers = useRef<NumberCalledPayload[]>([]);

  // Unlock audio context on first user gesture (required by browser autoplay policy)
  const audioUnlocked = useRef(false);
  useEffect(() => {
    const unlock = () => {
      if (audioUnlocked.current) return;
      audioUnlocked.current = true;
      // Play a silent buffer to unlock audio — close the context AFTER it finishes
      try {
        const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
        const buf = ctx.createBuffer(1, 1, 22050);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(ctx.destination);
        src.onended = () => {
          ctx.close().catch(() => {});
        };
        src.start(0);
      } catch {}
      // Play+pause the first cached audio element to prime the HTML5 audio pipeline
      // Reduced timeout for faster audio initialization
      setTimeout(() => {
        const first = audioCache.current.get(1);
        if (first) {
          first.play().catch(() => {});
          first.pause();
          first.currentTime = 0;
        }
      }, 20);
    };
    window.addEventListener('touchstart', unlock, { once: true });
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('click', unlock, { once: true });
    return () => {
      window.removeEventListener('touchstart', unlock);
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('click', unlock);
    };
  }, []);
  const [nextCountdown, setNextCountdown] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    window.location.reload();
  }, []);

  const [game, setGame] = useState<GameState>({
    phase: 'waiting',
    calledNumbers: new Set(),
    calledOrder: [],
    lastCalled: null,
    playerCount: 0,
    derash: 0,
    winnerInfo: null,
    bonusInfo: null,
    endMessage: null,
    winningPattern: WinPattern.any_line,
  });

  // ─── Preload all 75 number sounds into memory once ──────────────────────
  const audioCache = useRef<Map<number, HTMLAudioElement>>(new Map());

  useEffect(() => {
    // Lazy-load sounds: preload only the first 15 immediately (most likely to be called first),
    // then load the rest in the background in small batches to avoid saturating the network.
    async function preloadSounds() {
      const load = async (n: number) => {
        if (audioCache.current.has(n)) return;
        try {
          let buf = await idbGet<ArrayBuffer>('sounds', n);
          if (!buf) {
            const res = await fetch(`/sounds/${n}.wav`);
            buf = await res.arrayBuffer();
            idbPut('sounds', n, buf).catch(() => {});
          }
          const blob = new Blob([buf], { type: 'audio/wav' });
          const audio = new Audio(URL.createObjectURL(blob));
          audio.preload = 'auto';
          audioCache.current.set(n, audio);
        } catch {
          const audio = new Audio(`/sounds/${n}.wav`);
          audio.preload = 'auto';
          audioCache.current.set(n, audio);
        }
      };

      // Phase 1: load first 20 numbers immediately for instant playback
      await Promise.all(Array.from({ length: 20 }, (_, i) => load(i + 1)));

      // Phase 2: load remaining 55 in background batches of 15 for faster coverage
      // Use shorter delays to ensure sounds are ready when called
      const loadBatch = async (start: number, end: number) => {
        await Promise.all(Array.from({ length: end - start }, (_, i) => load(start + i)));
      };
      const scheduleBatch = (start: number, end: number, delay: number) => {
        setTimeout(() => {
          loadBatch(start, end).catch(() => {});
        }, delay);
      };
      scheduleBatch(21, 36, 200);
      scheduleBatch(36, 51, 400);
      scheduleBatch(51, 66, 600);
      scheduleBatch(66, 76, 800);
    }
    preloadSounds();
  }, []);

  function playSound(num: number) {
    if (!soundOnRef.current) return;
    try {
      const cached = audioCache.current.get(num);
      const audio = cached ?? new Audio(`/sounds/${num}.wav`);
      if (!cached) {
        audio.preload = 'auto';
        audioCache.current.set(num, audio);
      }

      // Prevent overlapping sounds from stacking when the same number is triggered rapidly.
      audio.pause();
      audio.currentTime = 0;

      const p = audio.play();
      if (p) {
        p.catch((err) => {
          // Autoplay blocked — retry once after a short delay
          // (happens when user hasn't interacted with the page yet)
          if (err?.name === 'NotAllowedError') {
            setTimeout(() => {
              audio.pause();
              audio.currentTime = 0;
              audio.play().catch(() => {});
            }, 300);
          }
        });
      }
    } catch {}
  }

  // ─── Load round + player entry ───────────────────────────────────────────
  useEffect(() => {
    if (!roundId) return;

    // ── Instant cache load — show UI immediately with cached round data ────
    const cached = sessionStorage.getItem(`roundCache:${roundId}`);
    if (cached) {
      try {
        const cachedRound = JSON.parse(cached);
        // Only use cache if it's fresh (< 30s old)
        if (Date.now() - cachedRound.timestamp < 30_000) {
          setRound(cachedRound);
          setGame((g) => ({
            ...g,
            playerCount: cachedRound.player_count,
            derash: cachedRound.derash,
            phase: 'active',
          }));
          setLoading(false); // Show UI instantly
        }
      } catch {}
    }

    async function load() {
      try {
        // Fetch round and called numbers immediately — don't block on cartelas
        const [r, calledNums] = await Promise.all([
          getRound(roundId!),
          getCalledNumbers(roundId!).catch(() => [] as number[]),
        ]);
        setRound(r);

        // Drain any NUMBER_CALLED events that arrived during the REST fetch.
        const buffered = pendingNumbers.current.splice(0);
        buffered.sort((a, b) => a.sequenceIndex - b.sequenceIndex);
        const restSet = new Set(calledNums);
        const mergedOrder = [...calledNums];
        for (const p of buffered) {
          if (!restSet.has(p.number)) {
            restSet.add(p.number);
            mergedOrder.push(p.number);
          }
        }

        const lastCalled = mergedOrder[mergedOrder.length - 1] ?? null;
        setGame((g) => ({
          ...g,
          calledNumbers: restSet,
          lastCalled,
          playerCount: r.player_count,
          derash: r.derash,
          calledOrder: mergedOrder,
          winningPattern: r.winning_pattern ?? WinPattern.any_line,
          phase:
            r.status === 'active'
              ? 'active'
              : r.status === 'completed'
                ? 'won'
                : r.status === 'void'
                  ? 'void'
                  : r.status === 'cancelled'
                    ? 'cancelled'
                    : 'waiting',
        }));

        // Clear round cache after successful load
        sessionStorage.removeItem(`roundCache:${roundId}`);

        if (r.status === 'completed' && r.winner_cartela_number) {
          getCartelaGridCached(roundId!, r.winner_cartela_number)
            .then((res) => setWinnerCartelaGrid(res.grid))
            .catch(() => {});
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load game');
      } finally {
        setLoading(false);
      }
    }

    async function loadCartelas() {
      // 1. Try sessionStorage + IDB cache first — instant for players who just joined
      const stored = sessionStorage.getItem(`myCartelaNumbers:${roundId}`);
      if (stored) {
        try {
          const nums: number[] = JSON.parse(stored);
          if (nums.length > 0) {
            const cached = await Promise.all(
              nums.map(async (num) => {
                const idb = await idbGet<{ cartela_number: number; grid: number[]; cachedAt?: number }>(
                  'cartelas',
                  `cartela:${num}`,
                );
                const CACHE_TTL_MS = 60 * 60 * 1000;
                if (idb && idb.cachedAt && Date.now() - idb.cachedAt < CACHE_TTL_MS)
                  return { cartelaNumber: num, cartelaGrid: idb.grid };
                try {
                  const fetched = await getCartelaGridCached(roundId!, num);
                  return { cartelaNumber: num, cartelaGrid: fetched.grid };
                } catch {
                  return null;
                }
              }),
            );
            const resolved = cached.filter(
              (c): c is { cartelaNumber: number; cartelaGrid: number[] } => c !== null && c.cartelaGrid.length > 0,
            );
            if (resolved.length > 0) {
              setMyCartelas(resolved);
              setCartelasLoaded(true);
              return; // done — no API call needed
            }
          }
        } catch {}
      }

      // 2. API call with up to 2 retries (300ms gap) for post-round-start race
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const result = await getMyCartelas(roundId!);
          if (result.cartelas.length > 0) {
            setMyCartelas(result.cartelas);
            setCartelasLoaded(true);
            return;
          }
        } catch {}
        if (attempt < 2) await new Promise((res) => setTimeout(res, 300));
      }
      setCartelasLoaded(true); // no cartelas — player is watching
    }

    load();
    loadCartelas();
  }, [roundId]);

  // ─── Socket ──────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!roundId) return;
    if (!socket.connected) socket.connect();
    socket.emit('JOIN_ROUND', { roundId, token: getJwtFromStorage() ?? '' });

    // Re-join the round room whenever the socket reconnects so events keep flowing
    // without requiring a manual page refresh.
    const onReconnect = () => {
      socket.emit('JOIN_ROUND', { roundId, token: getJwtFromStorage() ?? '' });
      // Also re-sync state immediately after reconnect to fill any missed events
      Promise.all([getRound(roundId).catch(() => null), getCalledNumbers(roundId).catch(() => [] as number[])])
        .then(([r, nums]) => {
          if (!r) return;
          const mergedSet = new Set(nums);
          setGame((g) => {
            if (g.phase === 'won' || g.phase === 'void' || g.phase === 'cancelled') return g;
            const last = nums[nums.length - 1] ?? g.lastCalled;
            const wp = r.winning_pattern ?? WinPattern.any_line;
            if (r.status === 'active') {
              return {
                ...g,
                phase: 'active',
                derash: r.derash,
                playerCount: r.player_count,
                calledNumbers: mergedSet,
                calledOrder: nums,
                lastCalled: last ?? g.lastCalled,
                winningPattern: wp,
              };
            }
            if (r.status === 'completed') {
              return {
                ...g,
                phase: 'won',
                derash: r.derash,
                playerCount: r.player_count,
                calledNumbers: mergedSet,
                calledOrder: nums,
                lastCalled: last ?? g.lastCalled,
                winningPattern: wp,
              };
            }
            if (r.status === 'void' || r.status === 'cancelled') {
              return {
                ...g,
                phase: r.status === 'void' ? 'void' : 'cancelled',
                endMessage: r.status === 'void' ? 'No winner — stake refunded.' : 'Round cancelled — stake refunded.',
                calledNumbers: mergedSet,
                calledOrder: nums,
                lastCalled: last ?? g.lastCalled,
              };
            }
            return g;
          });
        })
        .catch(() => {});
    };

    socket.on('connect', onReconnect);

    // Resync immediately when user switches back to the tab/app (Telegram WebView)
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      if (!socket.connected) {
        socket.connect();
        return; // onReconnect will handle the resync
      }
      // Socket still connected — just re-fetch missed numbers
      getCalledNumbers(roundId)
        .then((nums) => {
          setGame((g) => {
            if (g.phase === 'won' || g.phase === 'void' || g.phase === 'cancelled') return g;
            if (nums.every((n) => g.calledNumbers.has(n)) && g.calledNumbers.size === nums.length) return g;
            const mergedSet = new Set([...g.calledNumbers, ...nums]);
            const serverSet = new Set(nums);
            const wsExtras = g.calledOrder.filter((n) => !serverSet.has(n));
            const mergedOrder = [...nums, ...wsExtras];
            const last = mergedOrder[mergedOrder.length - 1] ?? g.lastCalled;
            return { ...g, calledNumbers: mergedSet, calledOrder: mergedOrder, lastCalled: last ?? g.lastCalled };
          });
        })
        .catch(() => {});
    };
    document.addEventListener('visibilitychange', onVisible);

    const onNumber = (p: NumberCalledPayload) => {
      setGame((g) => {
        // Ignore any stray NUMBER_CALLED events after the round is over
        if (g.phase === 'won' || g.phase === 'void' || g.phase === 'cancelled') return g;

        // If the REST fetch hasn't loaded yet (phase is still default/waiting from initial state
        // and calledOrder is empty), buffer this event so load() can merge it in order
        if (g.calledOrder.length === 0 && g.phase === 'waiting') {
          pendingNumbers.current.push(p);
          return g;
        }

        // Deduplicate: skip numbers already present (can arrive via REST + WS overlap)
        if (g.calledNumbers.has(p.number)) return g;

        const next = new Set(g.calledNumbers);
        next.add(p.number);
        return {
          ...g,
          calledNumbers: next,
          calledOrder: [...g.calledOrder, p.number],
          lastCalled: p.number,
          phase: g.phase === 'waiting' ? 'active' : g.phase,
        };
      });
      playSound(p.number);
    };
    const onStarted = (p: RoundStartedPayload) =>
      setGame((g) => ({
        ...g,
        phase: 'active',
        derash: p.derash,
        playerCount: p.playerCount,
        winningPattern: p.winningPattern ?? WinPattern.any_line,
      }));
    const onJoined = (p: PlayerJoinedPayload) => setGame((g) => ({ ...g, playerCount: p.playerCount }));
    const onWon = (p: RoundWonPayload) => {
      // Guard: only process ROUND_WON events for the current round
      if ((p as any).roundId && (p as any).roundId !== roundId) return;

      setGame((g) => ({ ...g, phase: 'won', winnerInfo: p, derash: p.totalDerash }));

      // Play winning sound
      if (soundOnRef.current) {
        try {
          const winAudio = new Audio('/sounds/bingo-win.mp3');
          winAudio.volume = 0.8;
          winAudio.pause();
          winAudio.currentTime = 0;
          winAudio.play().catch(() => {
            // Autoplay blocked - retry after short delay
            setTimeout(() => {
              winAudio.pause();
              winAudio.currentTime = 0;
              winAudio.play().catch(() => {});
            }, 300);
          });
        } catch {}
      }

      // Fetch the winning cartela grid so ALL users (including watchers) can see it
      // Retry up to 3 times in case the DB write hasn't propagated yet
      const winnerCartelaNum = p.winners[0]?.cartelaNumber;
      if (winnerCartelaNum && roundId) {
        const fetchGrid = async (retries = 3): Promise<void> => {
          for (let i = 0; i < retries; i++) {
            try {
              const res = await getCartelaGridCached(roundId, winnerCartelaNum);
              if (res.grid.length > 0) {
                setWinnerCartelaGrid(res.grid);
                return;
              }
            } catch {}
            if (i < retries - 1) await new Promise((r) => setTimeout(r, 600));
          }
        };
        void fetchGrid();
      }
    };
    const onVoid = (_p: RoundVoidPayload) =>
      setGame((g) => ({ ...g, phase: 'void', endMessage: 'No winner — stake refunded.' }));
    const onCancelled = (_p: RoundCancelledPayload) =>
      setGame((g) => ({ ...g, phase: 'cancelled', endMessage: 'Round cancelled — stake refunded.' }));
    const onRejected = (p: WinRejectedPayload) => {
      // Handle both payload shapes: { reason } (new) and { code, message } (legacy)
      const reason = p.reason ?? (p as any).code ?? (p as any).message ?? 'UNKNOWN';
      const silentReasons = ['ROUND_NOT_ACTIVE', 'DUPLICATE_CLAIM', 'CLAIM_WINDOW_CLOSED', 'NO_WINNING_LINE'];
      if (!silentReasons.includes(reason)) {
        setClaimError('Win rejected: ' + reason);
      }
      setClaimPending(false);
    };

    const onBonus = (p: RoundBonusPayload) => {
      setGame((g) => ({ ...g, bonusInfo: p }));
    };

    socket.on('NUMBER_CALLED', onNumber);
    socket.on('ROUND_STARTED', onStarted);
    socket.on('PLAYER_JOINED', onJoined);
    socket.on('ROUND_WON', onWon);
    socket.on('ROUND_BONUS', onBonus);
    socket.on('ROUND_VOID', onVoid);
    socket.on('ROUND_CANCELLED', onCancelled);
    socket.on('WIN_REJECTED', onRejected);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      socket.off('connect', onReconnect);
      socket.off('NUMBER_CALLED', onNumber);
      socket.off('ROUND_STARTED', onStarted);
      socket.off('PLAYER_JOINED', onJoined);
      socket.off('ROUND_WON', onWon);
      socket.off('ROUND_BONUS', onBonus);
      socket.off('ROUND_VOID', onVoid);
      socket.off('ROUND_CANCELLED', onCancelled);
      socket.off('WIN_REJECTED', onRejected);
      // Leave the round room so we stop receiving events from this round
      socket.emit('LEAVE_ROUND', { roundId });
    };
    // soundOn intentionally excluded — toggling sound must not reconnect the socket
  }, [roundId]);

  // ─── Re-sync the round from the server while it is active or still waiting ──
  // This prevents the board from freezing if socket events are delayed or missed.
  useEffect(() => {
    if (!roundId || !['waiting', 'active'].includes(game.phase)) return;
    // Poll at 800 ms — lightweight: only fetch called numbers (no heavy getRound).
    // This is a safety-net for missed WS events; normal delivery is via socket.
    const iv = setInterval(async () => {
      try {
        const nums = await getCalledNumbers(roundId).catch(() => null);
        if (!nums) return;

        setGame((g) => {
          if (g.phase === 'won' || g.phase === 'void' || g.phase === 'cancelled') return g;
          // Skip state update if the server hasn't added anything new
          if (nums.every((n) => g.calledNumbers.has(n)) && g.calledNumbers.size === nums.length) return g;

          // Merge — never remove a number (prevents flicker when REST lags behind WS)
          const mergedSet = new Set([...g.calledNumbers, ...nums]);
          const serverSet = new Set(nums);
          const wsExtras = g.calledOrder.filter((n) => !serverSet.has(n));
          const mergedOrder = [...nums, ...wsExtras];
          const last = mergedOrder[mergedOrder.length - 1] ?? g.lastCalled;
          return { ...g, calledNumbers: mergedSet, calledOrder: mergedOrder, lastCalled: last ?? g.lastCalled };
        });
      } catch {}
    }, 800);
    return () => clearInterval(iv);
  }, [game.phase, roundId]);
  useEffect(() => {
    if (game.phase !== 'won' && game.phase !== 'void' && game.phase !== 'cancelled') return;
    // Won: show winner cartela for 5 seconds then navigate
    // Void/cancelled: navigate after 3 seconds
    const delay = game.phase === 'won' ? 5 : 3;
    setNextCountdown(delay);
    const iv = setInterval(() => {
      setNextCountdown((p) => {
        if (p === null || p <= 1) {
          clearInterval(iv);
          return 0;
        }
        return p - 1;
      });
    }, 1000);
    return () => clearInterval(iv);
  }, [game.phase]);

  const nextRoundFiredRef = useRef(false);

  useEffect(() => {
    if (nextCountdown !== 0 || nextRoundFiredRef.current) return;
    nextRoundFiredRef.current = true;

    async function go() {
      const stake = Number(round?.stake ?? sessionStorage.getItem('selectedStake') ?? 0);

      for (let i = 0; i < 30; i++) {
        try {
          const allRounds = await getRounds();
          const next = allRounds.find((r) => Number(r.stake) === stake && r.status === 'pending' && r.id !== roundId);
          if (next) {
            sessionStorage.setItem('stakeSelectedForRound', next.id);
            sessionStorage.setItem('selectedRoundId', next.id);
            sessionStorage.setItem('selectedStake', String(next.stake));
            navigate(`/rounds/${next.id}/cartela`, { replace: true });
            return;
          }
        } catch (e) {
          console.error('[LiveGame] getRounds error:', e);
        }
        await new Promise<void>((r) => setTimeout(r, 1500));
      }
      navigate('/', { replace: true });
    }
    void go();
  }, [nextCountdown, navigate]);

  const toggleSound = useCallback(() => {
    setSoundOn((v) => {
      const n = !v;
      localStorage.setItem('soundOn', String(n));
      return n;
    });
  }, []);

  const toggleManualMode = useCallback(() => {
    if (myCartelas.length > 2) return; // disabled for more than 2 cartelas
    setManualMode((v) => {
      if (!v) {
        // switching to manual — reset manual marks
        setManuallyMarked(new Set());
        autoClaimed.current = false;
      }
      return !v;
    });
  }, [myCartelas.length]);

  const handleManualMark = useCallback(
    (val: number) => {
      if (!manualMode || val === 0) return;
      setManuallyMarked((prev) => {
        const next = new Set(prev);
        if (next.has(val)) next.delete(val);
        else next.add(val);
        return next;
      });
    },
    [manualMode],
  );

  const allCartelas = myCartelas;
  const marked = game.calledNumbers;
  const activeCartela = allCartelas[0];
  const grid: number[] = activeCartela?.cartelaGrid ?? [];

  function isMarkedForGrid(g: number[], i: number) {
    if (i === 12) return true; // free space
    const v = g[i];
    if (v === undefined || v === 0) return false;
    // In manual mode a cell only counts if the player tapped it AND the number was actually called.
    // Marking an uncalled number must not produce a winning line.
    if (manualMode) return manuallyMarked.has(v) && marked.has(v);
    return marked.has(v);
  }

  // Returns the indices that form winning lines for the given pattern
  function getLinesForPattern(p: WinPattern): number[][] {
    const ROWS = [
      [0, 1, 2, 3, 4],
      [5, 6, 7, 8, 9],
      [10, 11, 12, 13, 14],
      [15, 16, 17, 18, 19],
      [20, 21, 22, 23, 24],
    ];
    const COLS = [
      [0, 5, 10, 15, 20],
      [1, 6, 11, 16, 21],
      [2, 7, 12, 17, 22],
      [3, 8, 13, 18, 23],
      [4, 9, 14, 19, 24],
    ];
    switch (p) {
      case WinPattern.row:
        return ROWS;
      case WinPattern.column:
        return COLS;
      case WinPattern.diagonal_tl_br:
        return [[0, 6, 12, 18, 24]];
      case WinPattern.diagonal_tr_bl:
        return [[4, 8, 12, 16, 20]];
      case WinPattern.corners:
        return [[0, 4, 20, 24]];
      case WinPattern.full_house:
        return [Array.from({ length: 25 }, (_, i) => i)];
      default:
        return [...ROWS, ...COLS, [0, 6, 12, 18, 24], [4, 8, 12, 16, 20]];
    }
  }

  function hasWinForGrid(g: number[]) {
    if (!g.length) return false;
    const lines = getLinesForPattern(game.winningPattern);
    return lines.some((line) => line.every((i) => isMarkedForGrid(g, i)));
  }
  function winCellsForGrid(g: number[]) {
    const w = new Set<number>();
    if (!g.length) return w;
    const lines = getLinesForPattern(game.winningPattern);
    for (const line of lines) {
      if (line.every((i) => isMarkedForGrid(g, i))) line.forEach((i) => w.add(i));
    }
    return w;
  }

  // Win on ANY cartela
  const playerHasBingo = allCartelas.some((c) => hasWinForGrid(c.cartelaGrid));
  const winningCartelaNumber = allCartelas.find((c) => hasWinForGrid(c.cartelaGrid))?.cartelaNumber ?? null;
  const isWatching = cartelasLoaded && myCartelas.length === 0;

  const [notWinAlert, setNotWinAlert] = useState(false);

  const handleManualBingoClaim = useCallback(() => {
    if (!roundId || claimPending || !myCartelas.length) return;
    if (!playerHasBingo) {
      // No winning line — show alert and let them continue
      setNotWinAlert(true);
      setTimeout(() => setNotWinAlert(false), 2500);
      return;
    }
    autoClaimed.current = true;
    setClaimPending(true);
    setClaimError(null);
    socket.emit('CLAIM_WIN', { roundId, cartelaId: winningCartelaNumber ?? 0 });
  }, [roundId, claimPending, myCartelas, playerHasBingo, winningCartelaNumber]);

  // ─── Auto-claim win as soon as bingo is detected ─────────────────────────
  const autoClaimed = useRef(false);
  useEffect(() => {
    if (manualMode) return; // manual mode: player must press BINGO button
    if (
      !playerHasBingo ||
      game.phase !== 'active' ||
      !roundId ||
      !myCartelas.length ||
      claimPending ||
      autoClaimed.current
    )
      return;
    autoClaimed.current = true;
    setClaimPending(true);
    setClaimError(null);
    socket.emit('CLAIM_WIN', { roundId, cartelaId: winningCartelaNumber ?? 0 });
  }, [playerHasBingo, game.phase, roundId, myCartelas, claimPending, manualMode]);

  if (loading)
    return (
      <div
        style={{
          height: '100dvh',
          background: 'linear-gradient(180deg, #0b1220 0%, #111827 100%)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: '#cbd5e1',
          flexDirection: 'column',
          gap: 16,
        }}
      >
        Loading game...
      </div>
    );
  if (error || !round)
    return (
      <div
        style={{
          height: '100dvh',
          background: 'linear-gradient(180deg, #0b1220 0%, #111827 100%)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: '#f87171',
          padding: 24,
          textAlign: 'center',
          flexDirection: 'column',
          gap: 16,
        }}
      >
        <div>
          <div style={{ fontSize: 32, marginBottom: 8 }}>⚠️</div>
          {error ?? 'Could not load game'}
        </div>
        <button
          onClick={handleRefresh}
          disabled={refreshing}
          style={{
            padding: '10px 24px',
            fontSize: 14,
            fontWeight: 700,
            borderRadius: 8,
            border: 'none',
            background: 'linear-gradient(135deg, #22c55e 0%, #16a34a 100%)',
            color: '#fff',
            cursor: refreshing ? 'not-allowed' : 'pointer',
            opacity: refreshing ? 0.7 : 1,
            boxShadow: '0 4px 12px rgba(34,197,94,0.3)',
            transition: 'all 0.3s ease',
          }}
        >
          {refreshing ? '⟳ Refreshing...' : '↻ Refresh Page'}
        </button>
      </div>
    );

  const gameEnded = game.phase === 'won' || game.phase === 'void' || game.phase === 'cancelled';

  // Exact column colors from the screenshot (B, I, N, G, O)
  const HDR = ['#3b82f6', '#18b7b0', '#7654c7', '#dca72f', '#df6269'] as const;

  // ── image col colors: B=blue, I=green, N=purple, G=amber, O=red ──
  const colBg = (ci: number, called: boolean, isLast: boolean) => {
    if (isLast) return '#f5c518';
    if (!called) return 'rgba(255,255,255,0.06)';
    return `${HDR[ci]}`;
  };
  void colBg; // used below

  return (
    <div
      style={{
        height: '100dvh',
        background: 'linear-gradient(180deg, #17102f 0%, #13102b 100%)',
        color: '#fff',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        fontFamily: '-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
      }}
    >
      {/* ── ROUND META lives inside the board header now ── */}

      {/* ── PATTERN BADGE — hidden ── */}

      <style>{`@keyframes pulse { 0%, 100% { opacity: 0.5; transform: scale(0.8); } 50% { opacity: 1; transform: scale(1); } }
@keyframes lastCalledPulse { 0% { transform: scale(1); } 50% { transform: scale(1.08); } 100% { transform: scale(1); } }
@keyframes winnerPulse { 0%, 100% { transform: scale(1) rotate(0deg); } 50% { transform: scale(1.15) rotate(5deg); } }
@keyframes slideIn { from { opacity: 0; transform: translateY(20px); } to { opacity: 1; transform: translateY(0); } }
@keyframes shine { from { transform: translateX(-100%); } to { transform: translateX(100%); } }
@keyframes revealUp { from { opacity: 0; transform: translateY(16px); } to { opacity: 1; transform: translateY(0); } }
@keyframes goldGlow { 0%, 100% { box-shadow: 0 0 22px rgba(247,200,77,0.35), inset 0 -6px 14px rgba(0,0,0,0.25); transform: scale(1); } 50% { box-shadow: 0 0 42px rgba(247,200,77,0.6), inset 0 -6px 14px rgba(0,0,0,0.25); transform: scale(1.05); } }
@keyframes sweep { from { transform: translateX(-110%); } to { transform: translateX(210%); } }`}</style>

      {/* ── MAIN: LEFT board + RIGHT panel ── */}
      <div style={{ flex: 1, display: 'flex', overflow: 'hidden', minHeight: 0 }}>
        {/* ══ LEFT: 1–75 bingo board ══ */}
        <div
          style={{
            width: '47%',
            flexShrink: 0,
            display: 'flex',
            flexDirection: 'column',
            minHeight: 0,
            overflow: 'hidden',
            borderRight: '1px solid rgba(124,58,237,0.2)',
            background: '#13102b',
          }}
        >
          {/* ROUND META */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '6px 8px',
              flexShrink: 0,
              borderBottom: '1px solid rgba(124,58,237,0.16)',
            }}
          >
            <span
              style={{
                fontSize: 10,
                fontWeight: 900,
                color: '#c4b5fd',
                letterSpacing: 0.8,
                textTransform: 'uppercase',
              }}
            >
              Round {round.id.slice(-6).toUpperCase()}
            </span>
            <span
              style={{
                fontSize: 10,
                fontWeight: 900,
                color: '#8b7fc0',
                letterSpacing: 0.8,
                textTransform: 'uppercase',
              }}
            >
              {game.phase}
            </span>
          </div>

          {/* B I N G O headers */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(5,1fr)',
              gap: 2,
              padding: '4px 3px 2px',
              flexShrink: 0,
            }}
          >
            {COLS.map((c, ci) => (
              <div
                key={c}
                style={{
                  textAlign: 'center',
                  padding: '5px 0',
                  borderRadius: 5,
                  fontWeight: 900,
                  fontSize: 13,
                  background: HDR[ci],
                  color: '#fff',
                  letterSpacing: 0.5,
                }}
              >
                {c}
              </div>
            ))}
          </div>

          {/* Numbers 1–75: row-by-row under each column header */}
          {/* Row 0: 1,16,31,46,61 | Row 1: 2,17,32,47,62 | ... | Row 14: 15,30,45,60,75 */}
          <div
            style={{
              flex: 1,
              minHeight: 0,
              overflowY: 'auto',
              overflowX: 'hidden',
              display: 'grid',
              gridTemplateColumns: 'repeat(5, minmax(0, 1fr))',
              gridTemplateRows: 'repeat(15, minmax(22px, 1fr))',
              gap: 2,
              padding: '2px 3px 3px',
            }}
          >
            {Array.from({ length: 15 }, (_, row) =>
              Array.from({ length: 5 }, (_, col) => {
                const num = col * 15 + row + 1; // B:1-15, I:16-30, N:31-45, G:46-60, O:61-75
                const called = game.calledNumbers.has(num);
                const isLast = num === game.lastCalled;
                return (
                  <div
                    key={num}
                    style={
                      {
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRadius: 4,
                        background: isLast ? '#f5c518' : called ? '#5b21b6' : 'rgba(124,58,237,0.14)',
                        color: isLast ? '#1a1030' : called ? '#ede9fe' : '#8b7fc0',
                        fontSize: 14,
                        fontWeight: isLast ? 900 : called ? 800 : 500,
                        border: isLast
                          ? '2px solid #ffd54f'
                          : called
                            ? '1px solid rgba(167,139,250,0.6)'
                            : '1px solid rgba(124,58,237,0.22)',
                        minHeight: 22,
                        aspectRatio: '1',
                        transition: 'background 0.18s',
                        boxShadow: isLast
                          ? '0 0 12px rgba(245,197,24,0.65)'
                          : called
                            ? '0 0 8px rgba(167,139,250,0.45)'
                            : 'none',
                      } as React.CSSProperties
                    }
                  >
                    {num}
                  </div>
                );
              }),
            ).flat()}
          </div>

          {/* ── LEFT FOOTER: Leave / Refresh + BINGO button ── */}
          <div style={{ flexShrink: 0, background: '#13102b', borderTop: '1px solid rgba(124,58,237,0.2)' }}>
            {/* Leave / Refresh row */}
            <div style={{ display: 'flex', gap: 6, padding: '6px 6px 4px' }}>
              <button
                type="button"
                onClick={() => navigate('/', { replace: true })}
                style={{
                  flex: 1,
                  padding: '10px 0',
                  borderRadius: 8,
                  border: 'none',
                  background: 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)',
                  color: '#fff',
                  fontWeight: 800,
                  fontSize: 13,
                  cursor: 'pointer',
                  boxShadow: '0 3px 10px rgba(239,68,68,0.4)',
                }}
              >
                Leave
              </button>
              <button
                type="button"
                onClick={handleRefresh}
                disabled={refreshing}
                style={{
                  flex: 1,
                  padding: '10px 0',
                  borderRadius: 8,
                  border: 'none',
                  background: 'rgba(255,255,255,0.1)',
                  color: refreshing ? '#8b7fc0' : '#c4b5fd',
                  fontWeight: 700,
                  fontSize: 13,
                  cursor: refreshing ? 'not-allowed' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 5,
                }}
              >
                <span
                  style={{
                    display: 'inline-block',
                    fontSize: 14,
                    transform: refreshing ? 'rotate(180deg)' : 'none',
                    transition: 'transform 0.3s',
                  }}
                >
                  ↻
                </span>
                Refresh
              </button>
            </div>
          </div>
        </div>

        {/* ══ RIGHT PANEL ══ */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', background: '#13102b' }}>
          {/* PAYOUT BALANCE */}
          <div
            style={{
              padding: '10px 11px',
              flexShrink: 0,
              background: '#17102f',
              borderBottom: '1px solid rgba(124,58,237,0.2)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span
                style={{
                  fontSize: 10,
                  color: '#7a95b8',
                  fontWeight: 700,
                  letterSpacing: 1,
                  textTransform: 'uppercase',
                }}
              >
                Payout Balance
              </span>
              <span
                style={{
                  fontSize: 9,
                  color: '#8b7fc0',
                  fontWeight: 700,
                  letterSpacing: 0.8,
                  textTransform: 'uppercase',
                }}
              >
                ETB
              </span>
            </div>
            <div
              style={{
                marginTop: 4,
                fontSize: 22,
                fontWeight: 900,
                color: '#fbbf24',
                letterSpacing: -0.5,
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              {Math.round(game.derash)}
            </div>
            <div style={{ marginTop: 2, fontSize: 10, color: '#8b7fc0', fontWeight: 600 }}>Current payout balance</div>
          </div>

          {/* LAST CALLED */}
          <div
            style={{
              padding: '13px 11px 11px',
              flexShrink: 0,
              background: '#17102f',
              borderBottom: '1px solid rgba(124,58,237,0.2)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
              <span
                style={{
                  fontSize: 10,
                  color: '#7a95b8',
                  fontWeight: 700,
                  letterSpacing: 1,
                  textTransform: 'uppercase',
                }}
              >
                Last Called
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {/* Automatic toggle */}
                <div
                  onClick={myCartelas.length <= 2 ? toggleManualMode : undefined}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 7,
                    cursor: myCartelas.length <= 2 ? 'pointer' : 'not-allowed',
                    userSelect: 'none',
                    opacity: myCartelas.length > 2 ? 0.4 : 1,
                  }}
                >
                  <span style={{ fontSize: 11, color: '#c4b5fd', fontWeight: 600 }}>Automatic</span>
                  <div
                    style={{
                      width: 38,
                      height: 22,
                      borderRadius: 11,
                      background: !manualMode ? '#22c55e' : 'rgba(255,255,255,0.15)',
                      position: 'relative',
                      transition: 'background 0.2s',
                      flexShrink: 0,
                    }}
                  >
                    <div
                      style={{
                        position: 'absolute',
                        top: 3,
                        left: !manualMode ? 19 : 3,
                        width: 16,
                        height: 16,
                        borderRadius: '50%',
                        background: '#fff',
                        boxShadow: '0 1px 4px rgba(0,0,0,0.3)',
                        transition: 'left 0.2s',
                      }}
                    />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={toggleSound}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#a78bfa',
                    fontSize: 13,
                    cursor: 'pointer',
                    padding: 0,
                  }}
                >
                  {soundOn ? '🔊' : '🔇'}
                </button>
              </div>
            </div>
            {game.lastCalled != null ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                <div
                  style={{
                    width: 29,
                    height: 29,
                    borderRadius: 5,
                    flexShrink: 0,
                    background: HDR[getColIndex(game.lastCalled)],
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontWeight: 900,
                    fontSize: 13,
                    color: '#fff',
                    animation: 'lastCalledPulse 0.6s ease-in-out infinite',
                  }}
                >
                  {getColLabel(game.lastCalled)}
                </div>
                <div
                  style={{
                    fontSize: 50,
                    fontWeight: 900,
                    color: '#ffffff',
                    lineHeight: 1,
                    fontVariantNumeric: 'tabular-nums',
                    animation: 'lastCalledPulse 0.6s ease-in-out infinite',
                  }}
                >
                  {game.lastCalled}
                </div>
              </div>
            ) : (
              <div style={{ fontSize: 13, color: '#8b7fc0', padding: '7px 0' }}>
                {game.phase === 'waiting' ? 'Starting…' : '—'}
              </div>
            )}
          </div>

          {/* CALLED chips */}
          <div
            style={{
              padding: '7px 10px 6px',
              flexShrink: 0,
              background: '#13102b',
              borderBottom: '1px solid rgba(124,58,237,0.2)',
            }}
          >
            <div
              style={{
                fontSize: 10,
                color: '#7a95b8',
                fontWeight: 700,
                letterSpacing: 0.8,
                textTransform: 'uppercase',
                marginBottom: 5,
              }}
            >
              Called ({game.calledOrder.length}/75)
            </div>
            <div style={{ display: 'flex', gap: 4, overflowX: 'auto', paddingBottom: 2, scrollbarWidth: 'none' }}>
              {game.calledOrder.length === 0 ? (
                <span style={{ color: '#8b7fc0', fontSize: 11 }}>—</span>
              ) : (
                [...game.calledOrder]
                  .reverse()
                  .slice(0, 10)
                  .map((num, idx) => {
                    const ci = getColIndex(num);
                    const isFirst = idx === 0;
                    return (
                      <div
                        key={`chip-${num}`}
                        style={{
                          flexShrink: 0,
                          width: 32,
                          height: 32,
                          borderRadius: '50%',
                          background: isFirst ? HDR[ci] : 'rgba(124,58,237,0.22)',
                          border: isFirst ? `2px solid ${HDR[ci]}` : '1px solid rgba(124,58,237,0.35)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: 10,
                          fontWeight: 700,
                          color: isFirst ? '#fff' : '#a78bfa',
                          boxShadow: isFirst ? `0 0 10px ${HDR[ci]}88` : 'none',
                        }}
                      >
                        {num}
                      </div>
                    );
                  })
              )}
            </div>
          </div>

          {/* CARTELA CARDS — scrollable */}
          <div
            style={{
              flex: 1,
              overflowY: 'auto',
              padding: '4px 6px 10px',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              scrollbarWidth: 'none',
              alignItems: 'center',
            }}
          >
            {!isWatching && allCartelas.length > 0 ? (
              allCartelas.map((cartela, cardIdx) => {
                const cGrid = cartela.cartelaGrid;
                const winCells = winCellsForGrid(cGrid);
                const hasBingo = hasWinForGrid(cGrid);
                return (
                  <div
                    key={cartela.cartelaNumber}
                    style={{
                      flexShrink: 0,
                      width: '100%',
                      maxWidth: 232,
                      background: '#17102f',
                      borderRadius: 6,
                      overflow: 'hidden',
                      border: hasBingo ? '1.5px solid #22c55e' : '1px solid rgba(255,255,255,0.09)',
                    }}
                  >
                    {/* Card label */}
                    <div
                      style={{
                        padding: '2px 4px',
                        background: '#13102b',
                        borderBottom: '1px solid rgba(124,58,237,0.18)',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 3,
                      }}
                    >
                      <span style={{ fontSize: 7.5, fontWeight: 900, color: '#ffffff', letterSpacing: 0.4 }}>
                        #{cartela.cartelaNumber}
                      </span>
                      {hasBingo && <span style={{ fontSize: 7.5, fontWeight: 700, color: '#22c55e' }}>✓ BINGO</span>}
                      {game.phase === 'active' && claimPending && hasBingo && (
                        <span style={{ fontSize: 7.5, color: '#f59e0b' }}>⏳ Claiming…</span>
                      )}
                    </div>

                    {/* BINGO column headers */}
                    <div
                      style={{ display: 'grid', gridTemplateColumns: 'repeat(5,1fr)', gap: 1, padding: '1px 1px 1px' }}
                    >
                      {COLS.map((c, ci) => (
                        <div
                          key={c}
                          style={{
                            textAlign: 'center',
                            padding: '1px 0',
                            borderRadius: 2,
                            fontWeight: 800,
                            fontSize: 6.5,
                            background: HDR[ci],
                            color: '#fff',
                          }}
                        >
                          {c}
                        </div>
                      ))}
                    </div>

                    {/* 5×5 grid */}
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(5,1fr)',
                        gap: 0.5,
                        padding: '1px 1px 1px',
                      }}
                    >
                      {cGrid.map((val, idx) => {
                        const isFree = idx === 12;
                        const isM = isMarkedForGrid(cGrid, idx);
                        const isW = winCells.has(idx);
                        const canMark = manualMode && !isFree && val !== 0 && game.calledNumbers.has(val);
                        return (
                          <div
                            key={idx}
                            onClick={() => (canMark ? handleManualMark(val) : undefined)}
                            style={{
                              display: 'flex',
                              flexDirection: 'column',
                              alignItems: 'center',
                              justifyContent: 'center',
                              aspectRatio: '1',
                              borderRadius: 2,
                              background: isW
                                ? 'linear-gradient(135deg,#f59e0b,#d97706)'
                                : isM
                                  ? '#5b21b6'
                                  : 'rgba(124,58,237,0.14)',
                              color: isW ? '#000' : isM ? '#f4f7ff' : '#9eabc0',
                              fontSize: 13,
                              fontWeight: isW ? 900 : isM ? 700 : 500,
                              border: isW
                                ? '1px solid #fcd34d'
                                : isFree && !isM
                                  ? '1px solid rgba(245,197,24,0.4)'
                                  : 'none',
                              boxShadow: isW
                                ? '0 0 6px rgba(245,158,11,0.6)'
                                : isM
                                  ? '0 0 4px rgba(59,130,246,0.35)'
                                  : 'none',
                              transition: 'background 0.15s',
                              cursor: canMark ? 'pointer' : 'default',
                              outline: manualMode && canMark && !isM ? '1px dashed rgba(245,197,24,0.3)' : 'none',
                            }}
                          >
                            {val ? (
                              <span style={{ fontSize: '13px' }}>{val}</span>
                            ) : isFree ? (
                              <span style={{ fontSize: '16px' }}>★</span>
                            ) : (
                              ''
                            )}
                            {isFree && val ? <span style={{ fontSize: '7px', opacity: 0.7 }}>●</span> : ''}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })
            ) : isWatching ? (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flex: 1,
                  color: '#8b7fc0',
                  textAlign: 'center',
                  padding: 16,
                }}
              >
                <div style={{ fontSize: 28, marginBottom: 8 }}>👁</div>
                <div style={{ fontSize: 13, fontWeight: 700 }}>Watching</div>
              </div>
            ) : (
              Array.from({ length: 2 }, (_, i) => (
                <div
                  key={i}
                  style={{
                    width: '100%',
                    maxWidth: 220,
                    background: '#17102f',
                    borderRadius: 10,
                    border: '1px solid rgba(124,58,237,0.18)',
                    padding: '10px 8px',
                    opacity: 0.4,
                  }}
                >
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5,1fr)', gap: 2, marginBottom: 4 }}>
                    {COLS.map((c, ci) => (
                      <div key={c} style={{ height: 20, borderRadius: 3, background: HDR[ci], opacity: 0.5 }} />
                    ))}
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5,1fr)', gap: 2 }}>
                    {Array.from({ length: 25 }, (_, j) => (
                      <div key={j} style={{ height: 28, borderRadius: 4, background: 'rgba(255,255,255,0.06)' }} />
                    ))}
                  </div>
                </div>
              ))
            )}
            {claimError && (
              <div style={{ color: '#f87171', fontSize: 11, textAlign: 'center', padding: '4px 0' }}>{claimError}</div>
            )}
          </div>

          {/* ── BINGO button — bottom of right panel, manual mode only ── */}
          {!isWatching && game.phase === 'active' && manualMode && (
            <div
              style={{
                flexShrink: 0,
                padding: '6px 8px 10px',
                background: '#13102b',
                borderTop: '1px solid rgba(124,58,237,0.2)',
              }}
            >
              {notWinAlert && (
                <div
                  style={{
                    marginBottom: 6,
                    padding: '8px 10px',
                    borderRadius: 8,
                    background: 'rgba(239,68,68,0.15)',
                    border: '1px solid rgba(239,68,68,0.4)',
                    textAlign: 'center',
                    fontSize: 12,
                    color: '#f87171',
                    fontWeight: 700,
                  }}
                >
                  ❌ Not a winning line yet — keep playing!
                </div>
              )}
              {claimPending ? (
                <div
                  style={{
                    padding: '12px 0',
                    borderRadius: 10,
                    background: 'rgba(245,197,24,0.12)',
                    border: '1px solid rgba(245,197,24,0.3)',
                    textAlign: 'center',
                    fontSize: 14,
                    color: '#f59e0b',
                    fontWeight: 700,
                  }}
                >
                  ⏳ Claiming…
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleManualBingoClaim}
                  style={{
                    width: '100%',
                    padding: '12px 0',
                    borderRadius: 10,
                    border: 'none',
                    background: playerHasBingo
                      ? 'linear-gradient(135deg, #f5c518 0%, #f59e0b 100%)'
                      : 'linear-gradient(135deg, #241548 0%, #17102f 100%)',
                    color: playerHasBingo ? '#1a1030' : '#8b7fc0',
                    fontWeight: 900,
                    fontSize: 18,
                    cursor: 'pointer',
                    letterSpacing: 2,
                    textTransform: 'uppercase',
                    boxShadow: playerHasBingo ? '0 0 24px rgba(245,197,24,0.55)' : 'none',
                    animation: playerHasBingo ? 'lastCalledPulse 0.7s ease-in-out infinite' : 'none',
                    transition: 'background 0.3s, color 0.3s',
                  }}
                >
                  {playerHasBingo ? '🎉 BINGO!' : 'BINGO'}
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ── WINNER OVERLAY ── */}
      {game.phase === 'won' &&
        game.winnerInfo &&
        (() => {
          const wi = game.winnerInfo;
          const winCartelaNum = wi.winners[0]?.cartelaNumber ?? null;
          const winGrid: number[] =
            winnerCartelaGrid.length > 0
              ? winnerCartelaGrid
              : (allCartelas.find((c) => c.cartelaNumber === winCartelaNum)?.cartelaGrid ?? []);
          // Compute win cells directly against called numbers (independent of manualMode)
          const winCells = (() => {
            const w = new Set<number>();
            if (!winGrid.length) return w;
            const lines = getLinesForPattern(game.winningPattern);
            const isHit = (i: number) => {
              if (i === 12) return true; // free space
              const v = winGrid[i];
              return v !== undefined && v !== 0 && marked.has(v);
            };
            for (const line of lines) {
              if (line.every((i) => isHit(i))) line.forEach((i) => w.add(i));
            }
            return w;
          })();

          // Staggered entrance helper
          const anim = (delay: number) => ({ animation: `revealUp 0.5s cubic-bezier(0.22,1,0.36,1) ${delay}s both` });
          // Podium medals: gold / silver / bronze / slate
          const medalBg = (i: number) =>
            i === 0
              ? 'linear-gradient(135deg,#ffe9a8,#f7c84d 55%,#c9971f)'
              : i === 1
                ? 'linear-gradient(135deg,#f1f5f9,#cbd5e1 55%,#94a3b8)'
                : i === 2
                  ? 'linear-gradient(135deg,#f5c9a5,#d9915b 55%,#a86a35)'
                  : 'linear-gradient(135deg,#94a3b8,#64748b 55%,#475569)';
          const medalFg = (i: number) => (i <= 2 ? '#2a2110' : '#fff');

          return (
            <div
              style={{
                position: 'fixed',
                inset: 0,
                zIndex: 100,
                background:
                  'radial-gradient(120% 75% at 50% -5%, rgba(247,200,77,0.13) 0%, rgba(6,9,17,0.97) 42%, #04060c 100%)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                boxSizing: 'border-box',
                color: '#f8fafc',
                padding: '12px',
                fontFamily: '-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
              }}
            >
              <div
                style={{
                  width: '100%',
                  maxWidth: 372,
                  position: 'relative',
                  overflow: 'hidden',
                  boxSizing: 'border-box',
                  maxHeight: '96dvh',
                  overflowY: 'auto',
                  background: 'linear-gradient(180deg, rgba(20,25,40,0.97) 0%, rgba(10,14,24,0.98) 100%)',
                  border: '1px solid rgba(247,200,77,0.22)',
                  borderRadius: 18,
                  boxShadow: '0 32px 70px rgba(0,0,0,0.65), inset 0 1px 0 rgba(255,255,255,0.05)',
                  padding: '20px 16px 14px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 11,
                }}
              >
                {/* Sweeping gold hairline along the card's top edge */}
                <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 2, overflow: 'hidden' }}>
                  <div
                    style={{
                      width: '55%',
                      height: '100%',
                      background: 'linear-gradient(90deg, transparent, #f7c84d, transparent)',
                      animation: 'sweep 2.8s linear infinite',
                    }}
                  />
                </div>

                {/* ── Emblem + title ── */}
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 7, ...anim(0) }}>
                  <div
                    style={{
                      width: 70,
                      height: 70,
                      borderRadius: '50%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      background: 'radial-gradient(circle at 32% 26%, #fff3c9 0%, #f7c84d 45%, #c08a1c 100%)',
                      boxShadow: '0 0 34px rgba(247,200,77,0.4), inset 0 -6px 14px rgba(0,0,0,0.25)',
                      fontSize: 33,
                      animation: 'goldGlow 2.4s ease-in-out infinite',
                    }}
                  >
                    🏆
                  </div>
                  <div
                    style={{
                      fontSize: 29,
                      fontWeight: 900,
                      letterSpacing: 8,
                      lineHeight: 1,
                      paddingLeft: 8,
                      background: 'linear-gradient(180deg, #fffdf5 10%, #f7c84d 90%)',
                      WebkitBackgroundClip: 'text',
                      backgroundClip: 'text',
                      color: 'transparent',
                    }}
                  >
                    BINGO
                  </div>
                  <div
                    style={{
                      fontSize: 9,
                      fontWeight: 800,
                      letterSpacing: 3.4,
                      paddingLeft: 3.4,
                      color: '#8ea3c0',
                      textTransform: 'uppercase',
                    }}
                  >
                    {wi.winnerCount} Winner{wi.winnerCount !== 1 ? 's' : ''} Announced
                  </div>
                </div>

                <div
                  style={{
                    height: 1,
                    background: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.14), transparent)',
                  }}
                />

                {/* ── Winner rows ── */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, ...anim(0.12) }}>
                  {wi.winners.map((winner, idx) => (
                    <div
                      key={winner.cartelaNumber}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '8px 10px',
                        borderRadius: 12,
                        background:
                          idx === 0
                            ? 'linear-gradient(90deg, rgba(247,200,77,0.13), rgba(247,200,77,0.03))'
                            : 'rgba(255,255,255,0.04)',
                        border: idx === 0 ? '1px solid rgba(247,200,77,0.35)' : '1px solid rgba(255,255,255,0.08)',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
                        <div
                          style={{
                            width: 30,
                            height: 30,
                            borderRadius: '50%',
                            flexShrink: 0,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            background: medalBg(idx),
                            color: medalFg(idx),
                            fontWeight: 900,
                            fontSize: 12,
                            boxShadow: '0 2px 8px rgba(0,0,0,0.35)',
                          }}
                        >
                          {idx + 1}
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <div
                            style={{
                              fontSize: 13,
                              fontWeight: 800,
                              lineHeight: 1.15,
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                            }}
                          >
                            {winner.username}
                          </div>
                          <div style={{ fontSize: 9.5, color: '#93a7c4', fontWeight: 600 }}>
                            Cartela #{winner.cartelaNumber}
                          </div>
                        </div>
                      </div>
                      <div style={{ textAlign: 'right', flexShrink: 0 }}>
                        <div
                          style={{
                            fontSize: 14,
                            fontWeight: 900,
                            lineHeight: 1.1,
                            color: idx === 0 ? '#f7c84d' : '#e2e8f0',
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          {winner.amount > 0 ? Math.round(winner.amount) : '—'}
                        </div>
                        <div style={{ fontSize: 8, color: '#8ea3c0', fontWeight: 700, letterSpacing: 0.6 }}>ETB</div>
                      </div>
                    </div>
                  ))}
                </div>

                {/* ── Winning cartela ── */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', ...anim(0.2) }}>
                  <span
                    style={{
                      fontSize: 9,
                      fontWeight: 800,
                      letterSpacing: 2.2,
                      color: '#8ea3c0',
                      textTransform: 'uppercase',
                    }}
                  >
                    Winning Cartela
                  </span>
                  <span
                    style={{
                      padding: '2px 9px',
                      borderRadius: 999,
                      fontSize: 11,
                      fontWeight: 900,
                      background: 'rgba(247,200,77,0.14)',
                      border: '1px solid rgba(247,200,77,0.4)',
                      color: '#f7c84d',
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    #{winCartelaNum}
                  </span>
                </div>

                {winGrid.length > 0 && (
                  <div
                    style={{
                      background: 'rgba(255,255,255,0.03)',
                      border: '1px solid rgba(255,255,255,0.08)',
                      borderRadius: 12,
                      padding: '6px 6px 7px',
                      width: '70%',
                      margin: '0 auto',
                      ...anim(0.26),
                    }}
                  >
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5,1fr)', gap: 2, marginBottom: 2 }}>
                      {COLS.map((col, ci) => (
                        <div
                          key={col}
                          style={{
                            textAlign: 'center',
                            padding: '2px 0',
                            borderRadius: 3,
                            fontWeight: 800,
                            fontSize: 7,
                            background: HDR[ci],
                            color: '#fff',
                            letterSpacing: 0.5,
                          }}
                        >
                          {col}
                        </div>
                      ))}
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5,1fr)', gap: 2 }}>
                      {winGrid.map((val, idx) => {
                        const isFree = idx === 12;
                        const isM = isFree || (val !== 0 && marked.has(val));
                        const isW = winCells.has(idx);
                        return (
                          <div
                            key={idx}
                            style={{
                              aspectRatio: '1',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              borderRadius: 4,
                              fontWeight: isW ? 900 : isM ? 700 : 600,
                              fontSize: 10,
                              color: isW ? '#2a2110' : isM ? '#f1f5f9' : '#7f8da6',
                              background: isW
                                ? 'linear-gradient(180deg,#ffe9a8,#f7c84d)'
                                : isM
                                  ? 'rgba(255,255,255,0.11)'
                                  : 'rgba(255,255,255,0.045)',
                              border: isW
                                ? '1px solid #fff2c4'
                                : isM
                                  ? '1px solid rgba(255,255,255,0.14)'
                                  : '1px solid rgba(255,255,255,0.06)',
                              boxShadow: isW ? '0 0 10px rgba(247,200,77,0.55)' : 'none',
                            }}
                          >
                            {isFree ? '★' : val}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* ── Total payout ── */}
                {game.derash > 0 && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '9px 12px',
                      borderRadius: 12,
                      background: 'linear-gradient(90deg, rgba(247,200,77,0.10), rgba(247,200,77,0.02))',
                      border: '1px solid rgba(247,200,77,0.25)',
                      ...anim(0.32),
                    }}
                  >
                    <div>
                      <div
                        style={{
                          fontSize: 8.5,
                          fontWeight: 800,
                          letterSpacing: 1.8,
                          color: '#c9a24a',
                          textTransform: 'uppercase',
                        }}
                      >
                        Total Payout
                      </div>
                      <div style={{ fontSize: 9, color: '#8ea3c0', fontWeight: 600, marginTop: 2 }}>
                        Prize pool distributed
                      </div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <span
                        style={{
                          fontSize: 22,
                          fontWeight: 900,
                          color: '#f7c84d',
                          fontVariantNumeric: 'tabular-nums',
                          lineHeight: 1,
                        }}
                      >
                        {Math.round(game.derash)}
                      </span>
                      <span style={{ fontSize: 11, fontWeight: 800, color: '#c9a24a', marginLeft: 4 }}>ETB</span>
                    </div>
                  </div>
                )}

                {/* ── Bonus cartela winner ── */}
                {game.bonusInfo &&
                  (() => {
                    const b = game.bonusInfo;
                    return (
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          padding: '9px 11px',
                          borderRadius: 12,
                          background: 'linear-gradient(90deg, rgba(168,85,247,0.14), rgba(168,85,247,0.03))',
                          border: '1px solid rgba(168,85,247,0.30)',
                          ...anim(0.36),
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
                          <div
                            style={{
                              width: 28,
                              height: 28,
                              borderRadius: 9,
                              flexShrink: 0,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              fontSize: 14,
                              background: 'linear-gradient(135deg, rgba(168,85,247,0.35), rgba(139,92,246,0.18))',
                              border: '1px solid rgba(168,85,247,0.45)',
                            }}
                          >
                            🎁
                          </div>
                          <div style={{ minWidth: 0 }}>
                            <div
                              style={{
                                fontSize: 8.5,
                                fontWeight: 800,
                                letterSpacing: 1.6,
                                color: '#c4b5fd',
                                textTransform: 'uppercase',
                              }}
                            >
                              Bonus Cartela
                            </div>
                            <div
                              style={{
                                fontSize: 12,
                                fontWeight: 800,
                                color: '#f3f4f6',
                                lineHeight: 1.2,
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                              }}
                            >
                              {b.username}{' '}
                              <span style={{ color: '#a78bfa', fontWeight: 700, fontSize: 10 }}>
                                #{b.cartelaNumber}
                              </span>
                            </div>
                          </div>
                        </div>
                        <div style={{ textAlign: 'right', flexShrink: 0 }}>
                          <div style={{ fontSize: 15, fontWeight: 900, color: '#c084fc', lineHeight: 1 }}>
                            +{b.bonusAmount}
                          </div>
                          <div style={{ fontSize: 8, color: '#c4b5fd', fontWeight: 700 }}>ETB</div>
                        </div>
                      </div>
                    );
                  })()}

                {/* ── Next round countdown ── */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                    paddingTop: 2,
                    ...anim(0.42),
                  }}
                >
                  <span
                    style={{
                      width: 5,
                      height: 5,
                      borderRadius: '50%',
                      background: '#4ade80',
                      boxShadow: '0 0 6px rgba(74,222,128,0.8)',
                    }}
                  />
                  <span style={{ fontSize: 10, fontWeight: 700, color: '#8ea3c0', letterSpacing: 0.4 }}>
                    {nextCountdown !== null ? (
                      <>
                        Next round in <span style={{ color: '#f8fafc', fontWeight: 900 }}>{nextCountdown}s</span>
                      </>
                    ) : (
                      'Round complete'
                    )}
                  </span>
                </div>
              </div>
            </div>
          );
        })()}

      {/* ── VOID / CANCELLED ── */}
      {(game.phase === 'void' || game.phase === 'cancelled') && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 100,
            background: 'linear-gradient(135deg, rgba(10,14,26,0.98) 0%, rgba(30,20,20,0.98) 100%)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 16,
            padding: 24,
          }}
        >
          <div style={{ fontSize: 56, marginBottom: 8, animation: 'winnerPulse 0.8s ease-in-out infinite' }}>
            {game.phase === 'void' ? '🔄' : '⚠️'}
          </div>
          <div style={{ fontSize: 20, fontWeight: 800, color: '#f1f5f9', textAlign: 'center', letterSpacing: 0.5 }}>
            {game.endMessage}
          </div>
          {nextCountdown !== null && nextCountdown > 0 && (
            <div style={{ fontSize: 14, color: '#8b7fc0', marginTop: 12, fontWeight: 600 }}>
              Returning in {nextCountdown}s…
            </div>
          )}
        </div>
      )}
    </div>
  );
}
