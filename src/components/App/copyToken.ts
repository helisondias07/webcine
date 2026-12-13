export function copyRequestId() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (n) => n.toString(16).padStart(2, "0")).join("");
}

export type LocalCopyResult = {
  req?: string;
  ok?: boolean;
  time?: number;
  playing?: boolean;
  different?: boolean;
  reason?: string;
};

export type LocalCopyOutcome =
  | "stale"
  | "accepted"
  | "different"
  | "busy"
  | "staleSession"
  | "badToken"
  | "refused";

/** Correlate one server answer with the last request sent by this client. */
export function localCopyOutcome(
  lastRequest: string | null,
  result: LocalCopyResult,
): LocalCopyOutcome {
  if (!lastRequest || !result?.req || result.req !== lastRequest) {
    return "stale";
  }
  if (result.ok) {
    return "accepted";
  }
  if (result.different) {
    return "different";
  }
  if (
    result.reason === "busy" ||
    result.reason === "staleSession" ||
    result.reason === "badToken"
  ) {
    return result.reason;
  }
  return "refused";
}

// Compare size and three samples without reading the entire film into RAM.
// This is a compatibility check, not a guarantee of byte-for-byte identity.
export async function copyToken(file: File, room:string) {
  const size = 65536;
  const header = new TextEncoder().encode(JSON.stringify([room,file.size]));
  const bytes = new Uint8Array(header.length+3*size);
  bytes.set(header);
  let pos=header.length;
  for(const fraction of [0,0.5,1]){
    const start = Math.max(0,Math.floor((file.size-size)*fraction));
    bytes.set(new Uint8Array(await file.slice(start,start+size).arrayBuffer()),pos);
    pos+=size;
  }
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),
    n=>n.toString(16).padStart(2,"0")).join("");
}
