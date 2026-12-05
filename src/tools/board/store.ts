export const COLUMNS = ["backlog", "doing", "done"] as const;

export type Column = (typeof COLUMNS)[number];

export interface Card {
  id: string;
  title: string;
  note: string;
  column: Column;
  createdAt: string;
  updatedAt: string;
}

export interface Board {
  version: number;
  cards: Card[];
}

export interface BoardStore {
  load(): Promise<Board>;
  save(board: Board): Promise<void>;
}

export function emptyBoard(): Board {
  return { version: 0, cards: [] };
}

export class MemoryBoardStore implements BoardStore {
  private board: Board = emptyBoard();

  async load(): Promise<Board> {
    return structuredClone(this.board);
  }

  async save(board: Board): Promise<void> {
    this.board = structuredClone(board);
  }
}
