import type { WinPattern } from './enums.js';
export interface NumberCalledPayload {
    number: number;
    sequenceIndex: number;
    calledAt: Date;
}
export interface RoundStartedPayload {
    roundId: string;
    playerCount: number;
    derash: number;
    winningPattern: WinPattern;
}
export interface RoundWonPayload {
    roundId: string;
    winners: Array<{
        playerId: string;
        username: string;
        cartelaNumber: number;
        amount: number;
    }>;
    totalDerash: number;
    winnerCount: number;
    /** Complete ordered list of called numbers at the time the round ended */
    calledNumbers?: number[];
}
export interface RoundBonusPayload {
    playerId: string;
    username: string;
    cartelaNumber: number;
    bonusAmount: number;
}
export interface RoundVoidPayload {
    roundId: string;
    refundAmount: number;
}
export interface RoundCancelledPayload {
    roundId: string;
    refundAmount: number;
}
export interface PlayerJoinedPayload {
    playerCount: number;
}
export interface CartelaTakenPayload {
    cartelaNumbers: number[];
    playerCount: number;
}
export interface CartelaReservedPayload {
    cartelaNumbers: number[];
}
export interface WinRejectedPayload {
    reason: string;
}
export interface JoinRoundEvent {
    roundId: string;
    token: string;
}
export interface ClaimWinEvent {
    roundId: string;
    cartelaId: number;
}
/** Events emitted by the server and received by the client */
export interface ServerToClientEvents {
    NUMBER_CALLED: (payload: NumberCalledPayload) => void;
    ROUND_STARTED: (payload: RoundStartedPayload) => void;
    ROUND_WON: (payload: RoundWonPayload) => void;
    ROUND_BONUS: (payload: RoundBonusPayload) => void;
    ROUND_VOID: (payload: RoundVoidPayload) => void;
    ROUND_CANCELLED: (payload: RoundCancelledPayload) => void;
    PLAYER_JOINED: (payload: PlayerJoinedPayload) => void;
    CARTELA_TAKEN: (payload: CartelaTakenPayload) => void;
    CARTELA_RESERVED: (payload: CartelaReservedPayload) => void;
    CARTELA_UNRESERVED: (payload: CartelaReservedPayload) => void;
    WIN_REJECTED: (payload: WinRejectedPayload) => void;
}
/** Events emitted by the client and received by the server */
export interface ClientToServerEvents {
    JOIN_ROUND: (event: JoinRoundEvent) => void;
    LEAVE_ROUND: (event: {
        roundId: string;
    }) => void;
    CLAIM_WIN: (event: ClaimWinEvent) => void;
    CARTELA_RESERVE: (event: {
        roundId: string;
        cartelaNumbers: number[];
    }) => void;
    CARTELA_UNRESERVE: (event: {
        roundId: string;
        cartelaNumbers: number[];
    }) => void;
}
//# sourceMappingURL=websocket.d.ts.map