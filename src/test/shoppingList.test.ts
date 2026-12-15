import { describe, it, expect, vi } from "vitest";

const calls: any[] = [];
vi.mock("@/integrations/supabase/client", () => {
  const builder: any = {
    select: (...a: any[]) => { calls.push(["select", ...a]); return builder; },
    eq: (...a: any[]) => { calls.push(["eq", ...a]); return builder; },
    is: (...a: any[]) => { calls.push(["is", ...a]); return builder; },
  };
  return { supabase: { from: (t: string) => { calls.push(["from", t]); return builder; } } };
});

import { shoppingListCount } from "@/lib/shoppingList";

describe("contatore «Da riordinare»", () => {
  it("conta lato server solo le materie prime esaurite e non ancora riordinate", () => {
    shoppingListCount();
    expect(calls).toEqual([
      ["from", "raw_materials"],
      ["select", "id", { count: "exact", head: true }],
      ["eq", "is_out_of_stock", true],
      ["is", "reordered_at", null],
    ]);
  });
});
