/**
 * Top-K selection with a bounded binary min-heap (AI_SEARCH §8).
 *
 * The heap keeps the K best items seen so far, with the worst of them at the root, so each
 * new item is compared with the root and, if better, replaces it. That is O(n log k) time and
 * O(k) extra space, against O(n log n) for sorting every candidate.
 *
 * `better(a, b)` returns true when `a` should rank above `b`. It must be a strict total order
 * (break ties explicitly) for results to be deterministic.
 */
export function topK<T>(items: Iterable<T>, k: number, better: (a: T, b: T) => boolean): T[] {
  if (!Number.isInteger(k) || k < 0) throw new RangeError("k must be a non-negative integer");
  if (k === 0) return [];
  const heap: T[] = [];

  const at = (i: number): T => {
    if (i < 0 || i >= heap.length) throw new RangeError("heap index out of range");
    return heap[i] as T;
  };
  // In this heap, "worse" items rise to the root.
  const worse = (i: number, j: number): boolean => better(at(j), at(i));
  const swap = (i: number, j: number): void => {
    const tmp = at(i);
    heap[i] = at(j);
    heap[j] = tmp;
  };
  const siftUp = (index: number): void => {
    let i = index;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!worse(i, parent)) return;
      swap(i, parent);
      i = parent;
    }
  };
  const siftDown = (index: number): void => {
    let i = index;
    for (;;) {
      const left = 2 * i + 1;
      const right = left + 1;
      let target = i;
      if (left < heap.length && worse(left, target)) target = left;
      if (right < heap.length && worse(right, target)) target = right;
      if (target === i) return;
      swap(i, target);
      i = target;
    }
  };

  for (const item of items) {
    if (heap.length < k) {
      heap.push(item);
      siftUp(heap.length - 1);
    } else if (better(item, at(0))) {
      heap[0] = item;
      siftDown(0);
    }
  }
  return heap.sort((a, b) => (better(a, b) ? -1 : better(b, a) ? 1 : 0));
}
