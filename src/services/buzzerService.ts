import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getDatabase,
  ref,
  set,
  get,
  update,
  remove,
  onValue,
  onDisconnect,
  runTransaction,
  Database,
  Unsubscribe,
} from 'firebase/database';
import { config } from '../constants/config';
import { LiveBuzzerRoom, Player, ActiveCardEvent, RoomMediaState } from '../types';
import { POWER_CARDS } from '../data/powerCards';

type RoomUpdateListener = (room: LiveBuzzerRoom) => void;
type BuzzerWinnerListener = (data: { playerId: string; name: string; room: LiveBuzzerRoom }) => void;
type SimpleListener = () => void;

interface FirebaseRoomData {
  code: string;
  targetScore: number;
  status: 'lobby' | 'playing' | 'finished';
  players?: Record<string, Player>;
  buzzerState: 'locked' | 'open' | 'buzzed';
  buzzedBy?: { playerId: string; name: string; timestamp: number } | null;
  lockedOutPlayerIds?: Record<string, boolean>;
  currentOptions?: string[] | null;
  winner?: Player | null;
  lastScoreEvent?: {
    playerId: string;
    delta: number;
    newScore: number;
    timestamp: number;
    customMessage?: string | null;
  } | null;
  seenQuestionIds?: Record<string, boolean>;
  usedCardPlayerIds?: Record<string, string>;
  usedCardIds?: Record<string, boolean>;
  cardsPerPlayer?: number;
  playerCardUses?: Record<string, number>;
  activeCardEvent?: {
    cardId: string;
    playedBy: { id: string; name: string };
    timestamp: number;
  } | null;
  currentMedia?: RoomMediaState | null;
  createdAt?: number;
  lastActivity?: number;
}

function getDb(): Database {
  const app =
    getApps().length > 0
      ? getApp()
      : initializeApp({
          databaseURL: config.FIREBASE_DATABASE_URL,
          projectId: 'casino-games-3266e',
        });
  return getDatabase(app);
}

function normalizeRoom(raw: FirebaseRoomData): LiveBuzzerRoom {
  const playersArr: Player[] = raw.players
    ? Object.values(raw.players)
        .map((p) => ({
          ...p,
          usedCardId: p.usedCardId || (raw.usedCardPlayerIds && raw.usedCardPlayerIds[p.id]) || undefined,
        }))
        .sort((a, b) => a.id.localeCompare(b.id))
    : [];
  const lockedOut = raw.lockedOutPlayerIds
    ? Object.keys(raw.lockedOutPlayerIds).filter((k) => raw.lockedOutPlayerIds?.[k])
    : [];

  return {
    code: raw.code,
    targetScore: raw.targetScore || 10,
    status: raw.status || 'lobby',
    players: playersArr,
    buzzerState: raw.buzzerState || 'locked',
    buzzedBy: raw.buzzedBy || null,
    lockedOutPlayerIds: lockedOut,
    currentOptions: Array.isArray(raw.currentOptions) ? raw.currentOptions : null,
    winner: raw.winner || null,
    lastScoreEvent: raw.lastScoreEvent || null,
    seenQuestionIds: raw.seenQuestionIds
      ? Object.keys(raw.seenQuestionIds).filter((k) => raw.seenQuestionIds?.[k])
      : [],
    usedCardPlayerIds: raw.usedCardPlayerIds || {},
    usedCardIds: raw.usedCardIds || {},
    cardsPerPlayer: raw.cardsPerPlayer || 1,
    playerCardUses: raw.playerCardUses || {},
    activeCardEvent: raw.activeCardEvent || null,
    currentMedia: raw.currentMedia || null,
  };
}

class BuzzerService {
  private unsubRoom: Unsubscribe | null = null;
  private activeRoomCode: string | null = null;
  private activeRole: 'host' | 'player' | null = null;
  private activePlayerId: string | null = null;

  private prevBuzzerState: 'locked' | 'open' | 'buzzed' | null = null;
  private prevBuzzedTs: number | null = null;
  private prevCardEventTs: number | null = null;

  private roomListeners = new Set<RoomUpdateListener>();
  private winnerListeners = new Set<BuzzerWinnerListener>();
  private openedListeners = new Set<RoomUpdateListener>();
  private closedListeners = new Set<SimpleListener>();
  private kickedListeners = new Set<SimpleListener>();
  private cardPlayedListeners = new Set<(event: ActiveCardEvent) => void>();

  private serverTimeOffset = 0;
  private offsetSubscribed = false;

  private ensureServerTimeOffset() {
    if (this.offsetSubscribed) return;
    try {
      const db = getDb();
      this.offsetSubscribed = true;
      onValue(ref(db, '.info/serverTimeOffset'), (snap) => {
        const val = snap.val();
        if (typeof val === 'number') {
          this.serverTimeOffset = val;
        }
      });
    } catch {}
  }

  getServerNow(): number {
    this.ensureServerTimeOffset();
    return Date.now() + this.serverTimeOffset;
  }

  private subscribeToRoom(code: string) {
    this.ensureServerTimeOffset();
    if (this.unsubRoom) {
      this.unsubRoom();
      this.unsubRoom = null;
    }

    const db = getDb();
    const roomRef = ref(db, `rooms/${code}`);

    this.unsubRoom = onValue(roomRef, (snapshot) => {
      if (!snapshot.exists()) {
        // Room was closed by host
        if (this.activeRoomCode === code) {
          this.clearSession();
          this.closedListeners.forEach((cb) => cb());
        }
        return;
      }

      const raw = snapshot.val() as FirebaseRoomData;
      const room = normalizeRoom(raw);

      // Check if current player was kicked
      if (this.activeRole === 'player' && this.activePlayerId) {
        const stillInRoom = room.players.some((p) => p.id === this.activePlayerId);
        if (!stillInRoom) {
          this.clearSession();
          this.kickedListeners.forEach((cb) => cb());
          return;
        }
      }

      // Detect buzzer opened transition
      if (room.buzzerState === 'open' && this.prevBuzzerState !== 'open') {
        this.openedListeners.forEach((cb) => cb(room));
      }

      // Detect new buzzer winner transition
      if (
        room.buzzerState === 'buzzed' &&
        room.buzzedBy &&
        room.buzzedBy.timestamp !== this.prevBuzzedTs
      ) {
        this.prevBuzzedTs = room.buzzedBy.timestamp;
        this.winnerListeners.forEach((cb) =>
          cb({
            playerId: room.buzzedBy!.playerId,
            name: room.buzzedBy!.name,
            room,
          })
        );
      }

      // Detect active power card played transition (Full-screen reveal for everyone!)
      if (
        room.activeCardEvent &&
        room.activeCardEvent.timestamp !== this.prevCardEventTs
      ) {
        this.prevCardEventTs = room.activeCardEvent.timestamp;
        this.cardPlayedListeners.forEach((cb) => cb(room.activeCardEvent!));
      }

      this.prevBuzzerState = room.buzzerState;
      this.roomListeners.forEach((cb) => cb(room));
    });
  }

  private clearSession() {
    if (this.unsubRoom) {
      this.unsubRoom();
      this.unsubRoom = null;
    }
    this.activeRoomCode = null;
    this.activeRole = null;
    this.activePlayerId = null;
    this.prevBuzzerState = null;
    this.prevBuzzedTs = null;
    this.prevCardEventTs = null;
  }

  async createRoom(targetScore: number): Promise<{ ok: boolean; room?: LiveBuzzerRoom; error?: string }> {
    try {
      const db = getDb();
      const now = Date.now();
      const ROOM_TTL_MS = 24 * 60 * 60 * 1000;
      let code = '';
      for (let i = 0; i < 15; i++) {
        const candidate = String(Math.floor(1000 + Math.random() * 9000));
        const snap = await get(ref(db, `rooms/${candidate}`));
        const existingCreatedAt = snap.exists() ? snap.val()?.createdAt : null;
        if (!snap.exists() || (existingCreatedAt && now - existingCreatedAt > ROOM_TTL_MS)) {
          code = candidate;
          break;
        }
      }
      if (!code) code = String(Math.floor(10000 + Math.random() * 90000));

      const rawRoom: FirebaseRoomData = {
        code,
        targetScore: Number(targetScore) || 10,
        status: 'lobby',
        buzzerState: 'open',
        buzzedBy: null,
        currentOptions: null,
        winner: null,
        createdAt: now,
        lastActivity: now,
      };

      await set(ref(db, `rooms/${code}`), rawRoom);

      this.activeRoomCode = code;
      this.activeRole = 'host';
      this.prevBuzzerState = 'locked';
      this.prevBuzzedTs = null;
      this.subscribeToRoom(code);

      return { ok: true, room: normalizeRoom(rawRoom) };
    } catch (e: any) {
      return {
        ok: false,
        error: 'تعذر الاتصال بالسيرفر، تأكد من اتصالك بالإنترنت وحاول تاني',
      };
    }
  }

  async joinRoom(
    codeInput: string,
    nameInput: string
  ): Promise<{ ok: boolean; playerId?: string; room?: LiveBuzzerRoom; error?: string }> {
    try {
      const code = codeInput.trim();
      const name = nameInput.trim().slice(0, 14);
      if (!name) return { ok: false, error: 'اكتب اسمك الأول!' };

      const db = getDb();
      const roomRef = ref(db, `rooms/${code}`);
      const snap = await get(roomRef);

      if (!snap.exists()) {
        return { ok: false, error: 'الغرفة غير موجودة أو مغلقة' };
      }

      const raw = snap.val() as FirebaseRoomData;
      const ROOM_TTL_MS = 24 * 60 * 60 * 1000;
      if (raw.createdAt && Date.now() - raw.createdAt > ROOM_TTL_MS) {
        remove(roomRef).catch(() => {});
        return { ok: false, error: 'الغرفة غير موجودة أو انتهت صلاحيتها' };
      }
      const existingPlayers = raw.players ? Object.values(raw.players) : [];

      // Reconnect if a player with the exact same name is already in the room (prevents ghost duplicates on refresh)
      const existingMatch = existingPlayers.find(
        (p) => p.name.trim().toLowerCase() === name.toLowerCase()
      );

      let playerId: string;
      if (existingMatch) {
        playerId = existingMatch.id;
        await update(ref(db, `rooms/${code}/players/${playerId}`), {
          connected: true,
        });
      } else {
        if (existingPlayers.length >= 16) {
          return { ok: false, error: 'الغرفة ممتلئة (الحد الأقصى 16 لاعب)' };
        }
        playerId = `lp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const playerObj: Player = {
          id: playerId,
          name,
          score: 0,
          connected: true,
        };
        const playerRef = ref(db, `rooms/${code}/players/${playerId}`);
        await set(playerRef, playerObj);
      }

      // Automatically mark disconnected if phone drops offline
      try {
        onDisconnect(ref(db, `rooms/${code}/players/${playerId}/connected`)).set(false);
      } catch {
        // Ignore onDisconnect if unsupported
      }

      this.activeRoomCode = code;
      this.activeRole = 'player';
      this.activePlayerId = playerId;
      this.prevBuzzerState = raw.buzzerState || 'locked';
      this.prevBuzzedTs = raw.buzzedBy?.timestamp || null;
      this.subscribeToRoom(code);

      const updatedSnap = await get(roomRef);
      const room = normalizeRoom(updatedSnap.val() as FirebaseRoomData);
      return { ok: true, playerId, room };
    } catch (e: any) {
      return {
        ok: false,
        error: 'تعذر الدخول للغرفة، تأكد من الإنترنت وكود الغرفة',
      };
    }
  }

  async startGame(code: string, targetScore?: number) {
    try {
      const db = getDb();
      const roomRef = ref(db, `rooms/${code}`);
      const snap = await get(roomRef);
      if (!snap.exists()) return;
      const raw = snap.val() as FirebaseRoomData;

      const updates: Record<string, any> = {
        status: 'playing',
        buzzerState: 'open',
        buzzedBy: null,
        lockedOutPlayerIds: null,
        currentOptions: null,
        winner: null,
        lastScoreEvent: null,
        usedCardPlayerIds: null,
        usedCardIds: null,
        cardsPerPlayer: 1,
        playerCardUses: null,
        activeCardEvent: null,
        currentMedia: null,
        lastActivity: Date.now(),
      };
      if (targetScore) updates.targetScore = targetScore;
      if (raw.players) {
        Object.keys(raw.players).forEach((pid) => {
          updates[`players/${pid}/score`] = 0;
          updates[`players/${pid}/usedCardId`] = null;
        });
      }
      await update(roomRef, updates);
    } catch {}
  }

  async openBuzzer(code: string, resetLockouts = false, clearOptions = false) {
    try {
      const db = getDb();
      const roomRef = ref(db, `rooms/${code}`);
      await runTransaction(roomRef, (current: FirebaseRoomData | null) => {
        if (current === null) return null;
        const now = this.getServerNow();
        current.buzzerState = 'open';
        current.buzzedBy = null;
        current.lastActivity = now;
        if (resetLockouts) {
          current.lockedOutPlayerIds = {};
        }
        if (clearOptions) {
          current.currentOptions = null;
        }
        if (current.currentMedia && current.currentMedia.frozenAt && !current.currentMedia.revealed) {
          const frozenDuration = Math.max(0, now - current.currentMedia.frozenAt);
          current.currentMedia.startedAt = current.currentMedia.startedAt + frozenDuration;
          current.currentMedia.frozenAt = null;
          current.currentMedia.buzzedSecond = null;
          current.currentMedia.pointsValue = null;
        }
        return current;
      });
    } catch {}
  }

  async lockBuzzer(code: string, clearLockouts = true) {
    try {
      const db = getDb();
      const updates: Record<string, any> = {
        buzzerState: 'locked',
        buzzedBy: null,
        currentOptions: null,
        currentMedia: null,
        lastActivity: Date.now(),
      };
      if (clearLockouts) {
        updates.lockedOutPlayerIds = null;
      }
      await update(ref(db, `rooms/${code}`), updates);
    } catch {}
  }

  // ATOMIC FIRST-PRESS TRANSACTION: Guaranteed only the very first press wins!
  // applyLocally: false prevents optimistic UI flash ("أنت الأول") on losing devices before server confirms.
  async pressBuzzer(code: string, playerId: string): Promise<boolean> {
    try {
      const db = getDb();
      const roomRef = ref(db, `rooms/${code}`);
      const result = await runTransaction(
        roomRef,
        (current: FirebaseRoomData | null) => {
          // On Firebase RTDB speculative first pass, current can be null -> return null (not undefined) so Firebase fetches server state
          if (current === null) return null;
          if (current.buzzerState !== 'open') return undefined; // Abort: already buzzed or locked
          if (current.lockedOutPlayerIds && current.lockedOutPlayerIds[playerId]) return undefined;
          const player = current.players?.[playerId];
          if (!player) return undefined;

          const now = this.getServerNow();
          current.buzzerState = 'buzzed';
          current.buzzedBy = {
            playerId: player.id,
            name: player.name,
            timestamp: now,
          };

          // If media (e.g. image blur) is active, freeze it at this exact second!
          if (current.currentMedia && !current.currentMedia.frozenAt && !current.currentMedia.revealed) {
            const duration = current.currentMedia.revealDuration || 10;
            const elapsedSec = Math.min(
              duration,
              Math.max(0, Math.floor((now - current.currentMedia.startedAt) / 1000))
            );
            const points = elapsedSec <= 3 ? 3 : elapsedSec <= 6 ? 2 : 1;
            current.currentMedia.frozenAt = now;
            current.currentMedia.buzzedSecond = elapsedSec;
            current.currentMedia.pointsValue = points;
          }

          current.lastActivity = now;
          return current;
        },
        { applyLocally: false }
      );
      return Boolean(result.committed);
    } catch {
      return false;
    }
  }

  async updateScore(
    code: string,
    playerId: string,
    delta: number,
    reopenOnWrong = false,
    customMessage?: string
  ) {
    try {
      const db = getDb();
      const roomRef = ref(db, `rooms/${code}`);
      await runTransaction(roomRef, (current: FirebaseRoomData | null) => {
        if (current === null) return null;
        if (!current.players || !current.players[playerId]) return undefined;

        const player = current.players[playerId];
        player.score = (player.score || 0) + delta;
        current.lastActivity = Date.now();
        current.lastScoreEvent = {
          playerId,
          delta,
          newScore: player.score,
          timestamp: Date.now(),
          customMessage: customMessage?.trim() || null,
        };

        if (delta > 0) {
          // If media is active, reveal it 100%!
          if (current.currentMedia) {
            current.currentMedia.revealed = true;
          }

          if (player.score >= (current.targetScore || 10)) {
            current.status = 'finished';
            current.buzzerState = 'locked';
            current.winner = { id: player.id, name: player.name, score: player.score };
          } else {
            // Point awarded: automatically reopen buzzer for everyone!
            current.lockedOutPlayerIds = {};
            current.buzzerState = 'open';
            current.buzzedBy = null;
          }
        } else if (delta < 0) {
          // Penalty: if media was frozen, unfreeze blur and resume timer for other players!
          if (current.currentMedia && current.currentMedia.frozenAt && !current.currentMedia.revealed) {
            const frozenDuration = Math.max(0, this.getServerNow() - current.currentMedia.frozenAt);
            current.currentMedia.startedAt = current.currentMedia.startedAt + frozenDuration;
            current.currentMedia.frozenAt = null;
            current.currentMedia.buzzedSecond = null;
            current.currentMedia.pointsValue = null;
          }

          // Automatically reopen buzzer for other players!
          current.lockedOutPlayerIds = {};
          current.buzzerState = 'open';
          current.buzzedBy = null;
        }
        return current;
      });
    } catch {}
  }

  async setRoomMedia(code: string, media: RoomMediaState | null) {
    try {
      const db = getDb();
      await update(ref(db, `rooms/${code}`), {
        currentMedia: media,
        lastActivity: Date.now(),
      });
    } catch {}
  }

  async setRoomMediaRevealed(code: string, revealed = true) {
    try {
      const db = getDb();
      await update(ref(db, `rooms/${code}/currentMedia`), {
        revealed,
      });
    } catch {}
  }

  async setLiveOptions(code: string, options: string[] | null) {
    try {
      const db = getDb();
      await update(ref(db, `rooms/${code}`), {
        currentOptions: options,
        lastActivity: Date.now(),
      });
    } catch {}
  }

  // Broadcast revealed question ID so every contestant marks it seen locally too!
  async markSeenForRoom(code: string, questionId: string) {
    try {
      const db = getDb();
      await set(ref(db, `rooms/${code}/seenQuestionIds/${questionId}`), true);
    } catch {}
  }

  async kickPlayer(code: string, playerId: string) {
    try {
      const db = getDb();
      await remove(ref(db, `rooms/${code}/players/${playerId}`));
    } catch {}
  }

  async closeRoom(code: string) {
    try {
      const db = getDb();
      await remove(ref(db, `rooms/${code}`));
    } catch {}
    this.clearSession();
  }

  disconnect() {
    if (this.activeRoomCode && this.activeRole === 'player' && this.activePlayerId) {
      try {
        const db = getDb();
        remove(ref(db, `rooms/${this.activeRoomCode}/players/${this.activePlayerId}`)).catch(
          () => {}
        );
      } catch {}
    }
    this.clearSession();
  }

  async drawAndPlayPowerCard(
    code: string,
    playerId: string
  ): Promise<{ ok: boolean; cardId?: string; error?: string }> {
    try {
      const db = getDb();
      const roomRef = ref(db, `rooms/${code}`);
      let chosenCardId: string | null = null;

      const txResult = await runTransaction(roomRef, (current: FirebaseRoomData | null) => {
        if (current === null) return null;
        if (!current.players || !current.players[playerId]) return undefined;

        const player = current.players[playerId];
        const maxCards = current.cardsPerPlayer || 1;
        const usedCount =
          current.playerCardUses?.[playerId] ??
          (player.usedCardId || (current.usedCardPlayerIds && current.usedCardPlayerIds[playerId]) ? 1 : 0);

        if (usedCount >= maxCards) {
          return undefined; // Already used all allowed cards
        }

        const usedMap = current.usedCardIds || {};
        const allCardIds = POWER_CARDS.map((c) => c.id);
        const available = allCardIds.filter((id) => !usedMap[id]);
        const pool = available.length > 0 ? available : allCardIds;
        chosenCardId = pool[Math.floor(Math.random() * pool.length)];

        current.usedCardPlayerIds = current.usedCardPlayerIds || {};
        current.usedCardPlayerIds[playerId] = chosenCardId;

        current.playerCardUses = current.playerCardUses || {};
        current.playerCardUses[playerId] = usedCount + 1;

        current.usedCardIds = current.usedCardIds || {};
        current.usedCardIds[chosenCardId] = true;

        player.usedCardId = chosenCardId;

        current.activeCardEvent = {
          cardId: chosenCardId,
          playedBy: {
            id: player.id,
            name: player.name,
          },
          timestamp: Date.now(),
        };
        current.lastActivity = Date.now();
        return current;
      });

      if (!txResult.committed || !chosenCardId) {
        return { ok: false, error: 'لقد استهلكت كل كروتك المتاحة في هذا الجيم!' };
      }

      return { ok: true, cardId: chosenCardId };
    } catch (e: any) {
      return { ok: false, error: 'تعذر سحب الكارت، حاول مرة أخرى' };
    }
  }

  async grantExtraCardsToAll(code: string, delta = 1): Promise<{ ok: boolean; cardsPerPlayer?: number }> {
    try {
      const db = getDb();
      const roomRef = ref(db, `rooms/${code}`);
      let newLimit = 1;
      const txResult = await runTransaction(roomRef, (current: FirebaseRoomData | null) => {
        if (current === null) return null;
        newLimit = Math.max(1, (current.cardsPerPlayer || 1) + delta);
        current.cardsPerPlayer = newLimit;
        current.lastActivity = Date.now();
        return current;
      });
      return { ok: Boolean(txResult.committed), cardsPerPlayer: newLimit };
    } catch {
      return { ok: false };
    }
  }

  async distributeRandomCards(code: string): Promise<{ ok: boolean }> {
    try {
      const db = getDb();
      const roomRef = ref(db, `rooms/${code}`);
      const txResult = await runTransaction(roomRef, (current: FirebaseRoomData | null) => {
        if (current === null || !current.players) return current;
        const playerIds = Object.keys(current.players);
        if (playerIds.length === 0) return current;

        // Shuffle POWER_CARDS for fair random distribution
        const shuffled = [...POWER_CARDS.map((c) => c.id)];
        for (let i = shuffled.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
        }

        current.usedCardPlayerIds = current.usedCardPlayerIds || {};
        current.usedCardIds = current.usedCardIds || {};
        current.playerCardUses = current.playerCardUses || {};

        playerIds.forEach((pid, idx) => {
          const cardId = shuffled[idx % shuffled.length];
          current.players![pid].usedCardId = cardId;
          current.usedCardPlayerIds![pid] = cardId;
          current.usedCardIds![cardId] = true;
          const prevUses = current.playerCardUses![pid] || 0;
          current.playerCardUses![pid] = Math.max(1, prevUses);
        });

        current.lastActivity = Date.now();
        return current;
      });
      return { ok: Boolean(txResult.committed) };
    } catch {
      return { ok: false };
    }
  }

  onPowerCardPlayed(cb: (event: ActiveCardEvent) => void) {
    this.cardPlayedListeners.add(cb);
    return () => {
      this.cardPlayedListeners.delete(cb);
    };
  }

  onRoomUpdate(cb: RoomUpdateListener) {
    this.roomListeners.add(cb);
    return () => {
      this.roomListeners.delete(cb);
    };
  }

  onBuzzerWinner(cb: BuzzerWinnerListener) {
    this.winnerListeners.add(cb);
    return () => {
      this.winnerListeners.delete(cb);
    };
  }

  onBuzzerOpened(cb: RoomUpdateListener) {
    this.openedListeners.add(cb);
    return () => {
      this.openedListeners.delete(cb);
    };
  }

  onRoomClosed(cb: SimpleListener) {
    this.closedListeners.add(cb);
    return () => {
      this.closedListeners.delete(cb);
    };
  }

  onKicked(cb: SimpleListener) {
    this.kickedListeners.add(cb);
    return () => {
      this.kickedListeners.delete(cb);
    };
  }
}

export const buzzerService = new BuzzerService();
