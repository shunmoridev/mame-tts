// 直した版 (rev) と、音ができている版 (done) を比べて、古い音を鳴らしたり保存したりしないようにする
/** 直した。これから作る版の番号を返す */
export const touch = s => s.rev = (s.rev | 0) + 1;
/** 版 rev の音 b ができた。もう古い版なら false */
export const arrive = (s, rev, b) => { if (rev !== s.rev) return false; s.b = b; s.done = rev; return true; };
export const fresh = s => !!s.b && s.done === s.rev;
/** 今の版の音が全部そろったら1度だけ行う仕事。待つのは最後に頼まれた1つだけ */
export class Later {
  /** 今すぐ行えたら true */
  ask(list, job) { this.wait = { list, job }; return this.check(); }
  check() { const w = this.wait; if (!w || !w.list.every(fresh)) return false; this.wait = null; w.job(); return true; }
  cancel() { this.wait = null; }
}
