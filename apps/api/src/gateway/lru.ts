/** A map with least-recently-used eviction: once it holds more than `size` entries, the oldest read goes. */
export class Lru<K, V> {
  private readonly m = new Map<K, V>();
  constructor(private readonly size: number) {}
  get(k: K): V | undefined {
    const v = this.m.get(k);
    if (v !== undefined) {
      this.m.delete(k);
      this.m.set(k, v);
    }
    return v;
  }
  delete(k: K) {
    this.m.delete(k);
  }
  set(k: K, v: V) {
    this.m.delete(k);
    this.m.set(k, v);
    while (this.m.size > this.size) this.m.delete(this.m.keys().next().value as K);
  }
}
