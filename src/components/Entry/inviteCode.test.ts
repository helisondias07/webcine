import { describe, expect, it } from "vitest";

import { parseInvite, ROOM_CODE } from "./inviteCode";

const target = (input: string) => {
  const result = parseInvite(input);
  expect(result.ok).toBe(true);
  if (!result.ok) {
    throw new Error(result.error);
  }
  return { kind: result.kind, code: result.code, path: result.path };
};

describe("parseInvite: cada formato mantém o seu destino", () => {
  it("leva /r/<alias> para a rota permanente, sem virar /watch", () => {
    expect(target("https://webcinetv.com.br/r/minha-sala")).toEqual({
      kind: "r",
      code: "minha-sala",
      path: "/r/minha-sala",
    });
  });

  it("aceita /r/ com consulta e fragmento, sem os carregar", () => {
    expect(target("webcinetv.com.br/r/noite?utm=origem#chat")).toEqual({
      kind: "r",
      code: "noite",
      path: "/r/noite",
    });
  });

  it("aceita caminho relativo de /r/ colado cru", () => {
    expect(target("/r/minha-sala").path).toBe("/r/minha-sala");
  });

  it("aceita um host com porta, como no ensaio local", () => {
    expect(target("http://127.0.0.1:5783/r/minha-sala").path).toBe(
      "/r/minha-sala",
    );
    expect(target("http://127.0.0.1:5783/watch/sala-1").path).toBe(
      "/watch/sala-1",
    );
  });

  it("leva /watch/<id> para a rota de identificador", () => {
    expect(target("https://webcinetv.com.br/watch/abc")).toEqual({
      kind: "watch",
      code: "abc",
      path: "/watch/abc",
    });
  });

  it("aceita os limites do servidor: 3 e 80 caracteres", () => {
    expect(target("https://webcinetv.com.br/watch/abc").code).toBe("abc");
    const long = "a".repeat(80);
    expect(target(`https://webcinetv.com.br/watch/${long}`)).toEqual({
      kind: "watch",
      code: long,
      path: `/watch/${long}`,
    });
  });

  it("não confunde sala com sala-2", () => {
    expect(target("sala").path).toBe("/watch/sala");
    expect(target("sala-2").path).toBe("/watch/sala-2");
    expect(target("/r/sala").path).toBe("/r/sala");
    expect(target("/r/sala-2").path).toBe("/r/sala-2");
  });

  it("trata o formato antigo de hash como identificador de sala", () => {
    expect(target("#sala-123")).toEqual({
      kind: "watch",
      code: "sala-123",
      path: "/watch/sala-123",
    });
    expect(target("https://webcinetv.com.br/#sala-123").path).toBe(
      "/watch/sala-123",
    );
  });

  it("aceita código cru e normaliza maiúsculas para minúsculas", () => {
    expect(target("sala-123").path).toBe("/watch/sala-123");
    expect(target("Sala-ABC").path).toBe("/watch/sala-abc");
    expect(target("https://webcinetv.com.br/r/Noite-2").path).toBe("/r/noite-2");
  });
});

describe("parseInvite: recusa o que o servidor também recusaria", () => {
  it("recusa curto, longo, maiúsculo não normalizável e caractere estranho", () => {
    for (const bad of [
      "",
      "   ",
      "ab",
      "a".repeat(81),
      "sala 123",
      "sala_123",
      "/watch/",
      "/r/",
      "https://webcinetv.com.br/watch/",
    ]) {
      const result = parseInvite(bad);
      expect(result.ok, bad).toBe(false);
      if (!result.ok) {
        expect(result.error.length).toBeGreaterThan(10);
      }
    }
  });

  it("usa exatamente a regra do servidor", () => {
    expect(ROOM_CODE.source).toBe("^[a-z0-9-]{3,80}$");
    expect(ROOM_CODE.test("abc")).toBe(true);
    expect(ROOM_CODE.test("Sala")).toBe(false);
    expect(ROOM_CODE.test("sala_2")).toBe(false);
  });
});
