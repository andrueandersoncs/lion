// Execute the judgment over the supplied environment. Receiver and
// argument observations are ordered. No JavaScript code evaluation.
export function interpret(rules, scope) {
  const bindings = Object.assign(Object.create(null), scope, {
    Array,
    Object,
    true: true,
    false: false,
    undefined,
    0: 0,
  });
  function ref(name) {
    const [key, member] = name.split(".");
    if (!Object.hasOwn(bindings, key)) {
      throw new TypeError("Unknown leaf");
    }
    const value = bindings[key];
    return member ? [value, value[member]] : [undefined, value];
  }
  function value(n) {
    if (typeof n === "string") {
      return n.startsWith('"') ? JSON.parse(n) : ref(n)[1];
    }
    const [op, a, b, c] = n;
    switch (op) {
      case "group":
        return value(a);
      case "!":
        return !value(a);
      case "typeof":
        return typeof value(a);
      case "===":
        return value(a) === value(b);
      case ">":
        return value(a) > value(b);
      case "in":
        return value(a) in value(b);
      case "at":
        return value(a)[value(b)];
      case "&&":
        return value(a) && value(b);
      case "||":
        return value(a) || value(b);
      case "?":
        return value(a) ? value(b) : value(c);
      case "someKey":
        return n.slice(1).some((k) => k in bindings.proof);
      default: {
        const [receiver, fn] = ref(op);
        return Reflect.apply(fn, receiver, n.slice(1).map(value));
      }
    }
  }
  function block(lines) {
    for (const line of lines) {
      const [op, a, b] = line;
      if (op === "return") {
        return { answer: value(a) };
      }
      if (op === "let") {
        bindings[a] = value(b);
      } else if (op === "if") {
        if (value(a)) {
          const done = block(line.slice(2));
          if (done) {
            return done;
          }
        }
      } else {
        throw new TypeError("Unknown command");
      }
    }
  }
  const done = block(rules);
  if (!done) {
    throw new TypeError("Missing answer");
  }
  return done.answer;
}
