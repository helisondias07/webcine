// Local-copy comparison. The room-scoped token stays off the roster and the
// wire; it is only compared between the viewers of the same copy.
//
// D1 (G4): the Durable Object hibernates after ~10 s idle and the module comes
// back empty, so this state is written to SQLite by worker/room-do.ts and
// restored on wake (snapshot/restore below). Without that, a reconnecting
// viewer was told the copy was at 0 s.

const TOKEN_PATTERN = /^[a-f0-9]{64}$/;

export type LocalCopiesSnapshot = {
  members: Array<{ id: string; token: string }>;
  offset: number;
  since: number | null;
};

export class LocalCopies {
  private members = new Map<string,string>();
  private offset = 0;
  private since: number | null = null;
  private readonly now:()=>number;
  constructor(now:()=>number = Date.now) { this.now=now; }
  get active(){ return this.members.size > 0 }
  private at(){
    return this.offset + (this.since === null ? 0 : Math.max(0,this.now()-this.since)/1000);
  }
  join(id:string, token:unknown) {
    if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) return {ok:false};
    for(const [peer,value] of this.members){
      if(peer!==id && value!==token) return {ok:false, different:true};
    }
    this.members.set(id,token);
    return {ok:true, time:this.at(), playing:this.since!==null};
  }
  exit(id:string){
    if(this.members.delete(id) && !this.active) this.clear();
  }
  clear(){this.members.clear();this.offset=0;this.since=null}
  play(){if(this.active && this.since===null)this.since=this.now()}
  pause(){if(this.active){this.offset=this.at();this.since=null}}
  seek(time:number){if(this.active && Number.isFinite(time) && time>=0){
    this.offset=time;
    if(this.since!==null)this.since=this.now();
  }}

  /** Everything needed to rebuild this group after a Durable Object wake. */
  snapshot(): LocalCopiesSnapshot {
    return {
      members: Array.from(this.members, ([id, token]) => ({ id, token })),
      offset: this.offset,
      since: this.since,
    };
  }

  /**
   * Rebuilds from a stored snapshot. A missing, empty or malformed snapshot
   * starts clean, exactly like a room whose copy group never existed.
   */
  restore(snapshot: LocalCopiesSnapshot | null | undefined): void {
    this.clear();
    if (!snapshot || !Array.isArray(snapshot.members)) {
      return;
    }
    for (const member of snapshot.members) {
      if (
        member &&
        typeof member.id === "string" &&
        typeof member.token === "string" &&
        TOKEN_PATTERN.test(member.token)
      ) {
        this.members.set(member.id, member.token);
      }
    }
    if (!this.members.size) {
      return;
    }
    const offset = Number(snapshot.offset);
    this.offset = Number.isFinite(offset) && offset >= 0 ? offset : 0;
    const since = snapshot.since === null || snapshot.since === undefined
      ? null
      : Number(snapshot.since);
    this.since = since !== null && Number.isFinite(since) ? since : null;
  }
}
