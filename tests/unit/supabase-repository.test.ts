import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SupabaseRepository } from "@/lib/data/supabase-repository";
import { fetchWithTimeout } from "@/lib/supabase/fetch";

afterEach(() => vi.unstubAllGlobals());

/** Minimal PostgREST stand-in: like Supabase, it never returns more than 1,000 rows. */
function fakeDb(total: number): SupabaseClient {
  const rows = Array.from({ length: total }, (_, i) => ({ id: String(i), content: `m${i}`, role: "user" }));
  const from = () => {
    let ascending = true;
    let start = 0;
    let end = Infinity;
    const query = {
      select: () => query,
      eq: () => query,
      order: (_col: string, opts: { ascending: boolean }) => ((ascending = opts.ascending), query),
      limit: (n: number) => ((end = n - 1), query),
      range: (a: number, b: number) => ((start = a), (end = b), query),
      returns: async () => ({
        data: (ascending ? rows : [...rows].reverse()).slice(start, Math.min(end + 1, start + 1000)),
        error: null,
      }),
    };
    return query;
  };
  return { from } as unknown as SupabaseClient;
}

describe("Supabase messages", () => {
  it.each([0, 3, 1000, 2300])("returns all %i messages of a conversation, in order", async (total) => {
    const messages = await new SupabaseRepository(fakeDb(total), "u").listMessages("c");
    expect(messages).toHaveLength(total);
    if (total) expect(messages.at(-1)?.content).toBe(`m${total - 1}`);
  });

  it("returns the most recent messages when limited", async () => {
    const messages = await new SupabaseRepository(fakeDb(50), "u").listMessages("c", { limit: 2 });
    expect(messages.map((m) => m.content)).toEqual(["m48", "m49"]);
  });
});

describe("Supabase requests", () => {
  it("stop after the deadline instead of hanging", async () => {
    vi.stubGlobal("fetch", (_url: string, init: RequestInit) =>
      new Promise((_, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason))),
    );
    await expect(fetchWithTimeout("https://projet.supabase.co", {}, 20)).rejects.toMatchObject({ name: "TimeoutError" });
  });
});
