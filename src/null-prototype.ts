/**
 * A lookup table written as `{ __proto__: null, ... }`. A computed read answers only the
 * table's own keys, never a key inherited from `Object.prototype` such as `constructor`.
 */
export type NullPrototype<T> = T & { readonly __proto__: null };
