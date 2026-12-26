/**
 * The shape of a JSON value as the API's document gives it, kept to what says which JSON the value
 * is (scripts/answer-shapes.mjs), and the check that a value is of it.
 */

/**
 * A shape: the JSON types a value may be, its members, those it needs, its items, its branches and,
 * where a member tells the branches apart, that member and the value each branch gives it, in the
 * branches' order.
 */
export interface Shape {
  readonly type?: string | readonly string[];
  readonly properties?: Readonly<Record<string, Shape>>;
  readonly required?: readonly string[];
  readonly items?: Shape;
  readonly anyOf?: readonly Shape[];
  readonly oneOf?: readonly Shape[];
  readonly tag?: { readonly name: string; readonly values: readonly string[] };
  readonly additionalProperties?: Shape;
}

/**
 * An operation of the API: the SDK's method that calls it, and its answer where the call goes
 * through, null where that is a 204 with no body.
 */
export interface Operation {
  readonly name: string;
  readonly answer: Shape | null;
}

/**
 * Whether `value` is of `shape`: of one of its types and of one of its branches, with each member
 * it needs, and each member and item of its shape. A member the shape doesn't name passes, since
 * the API may add one, and so does any value where the shape names no type.
 */
export function fits(shape: Shape, value: unknown): boolean {
  if (shape.type !== undefined) {
    const types: readonly string[] = typeof shape.type === 'string' ? [shape.type] : shape.type;
    if (!types.some((type) => isType(type, value))) return false;
  }
  if (shape.anyOf !== undefined && !fitsBranch(shape.anyOf, shape.tag, value)) return false;
  if (shape.oneOf !== undefined && !fitsBranch(shape.oneOf, shape.tag, value)) return false;
  if (Array.isArray(value)) {
    const items = shape.items;
    return items === undefined || value.every((item: unknown) => fits(items, item));
  }
  if (isObject(value)) {
    if (shape.required?.some((name) => !Object.hasOwn(value, name))) return false;
    return Object.entries(value).every(([name, member]) => {
      const rule =
        shape.properties !== undefined && Object.hasOwn(shape.properties, name)
          ? shape.properties[name]
          : shape.additionalProperties;
      return rule === undefined || fits(rule, member);
    });
  }
  return true;
}

/**
 * Whether `value` is of one of `branches`. Where `tag` tells them apart, a value of a kind a branch
 * gives is held to that branch alone, and one of a kind none gives is taken as it comes, since the
 * API may add one.
 */
function fitsBranch(branches: readonly Shape[], tag: Shape['tag'], value: unknown): boolean {
  if (tag !== undefined && isObject(value)) {
    const kind = value[tag.name];
    if (typeof kind === 'string') {
      const branch = branches[tag.values.indexOf(kind)];
      return branch === undefined || fits(branch, value);
    }
  }
  return branches.some((branch) => fits(branch, value));
}

/** Whether `value` is of the JSON type `type` names. */
function isType(type: string, value: unknown): boolean {
  switch (type) {
    case 'null':
      return value === null;
    case 'boolean':
      return typeof value === 'boolean';
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number';
    case 'integer':
      return Number.isInteger(value);
    case 'array':
      return Array.isArray(value);
    case 'object':
      return isObject(value);
    default:
      return false;
  }
}

/** Whether `value` is a JSON object, which is neither null nor an array. */
function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
