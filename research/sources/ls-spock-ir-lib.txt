//! A checked model, ready to compile (RFD0001).
//!
//! `spock_ir` is the contract between spock's front end and its engine. The front end parses a
//! `.spock` module, checks its types, picks one model, and lowers both into a [`Program`]: every
//! name is resolved to an id, every expression carries its type, abstract types are the atoms
//! the model gave them, and every constant is bound. The engine compiles a [`Program`] and
//! checks it. Nothing in here is evaluated: constants are expressions the engine evaluates when
//! it compiles.
//!
//! The IR has no syntax sugar. A `require c;` is an [`Step::If`] whose `else` is
//! [`Step::Stop`], `any x in S { .. }` and `let x = one_of(S);` are both [`Step::OneOf`], an
//! `Option<T>` is a [`TypeDef`] of two constructors, and a closure is a [`Function`].
//!
//! Ids index the tables of the [`Program`]: a [`TypeId`] indexes [`Program::types`], a [`Ty`]
//! [`Program::tys`], and so on. A [`LocalId`] indexes the `locals` of the body it appears in.
//! [`Program::validate`] checks that every id is in range and that the model's functions have
//! the shapes it needs.
//!
//! Besides the program, the contract holds what passes between the two sides around a check:
//! a [`Value`], as the engine reports one and spock writes it, and a [`Trace`] of a system's
//! run, which the front end reads and the engine checks against the model (RFD0008).

use std::fmt;

use serde::{Deserialize, Serialize};

pub mod bitvec;
mod branching;
mod past;
mod probability;
mod trace;
mod validate;
mod value;

pub use branching::{BranchFormula, BranchOp};
pub use past::PastFormula;
pub use probability::ProbabilityOp;
pub use trace::{Event, Seen, Trace};
pub use validate::Invalid;
pub use value::{Value, abstract_atom, positional};

/// A model and everything it uses, closed over: no free names, no unbound constants.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
pub struct Program {
    /// The source files, for [`Span::file`].
    pub files: Vec<String>,
    /// Every type an expression or a declaration has, each once: equal types have equal [`Ty`].
    pub tys: Vec<Type>,
    /// Structs, variants and atom types.
    pub types: Vec<TypeDef>,
    pub consts: Vec<Const>,
    pub fns: Vec<Function>,
    pub actions: Vec<Action>,
    /// The struct every state is a value of.
    pub state: TypeId,
    pub model: Model,
}

macro_rules! id {
    ($(#[$doc:meta])* $name:ident) => {
        $(#[$doc])*
        #[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Hash)]
        pub struct $name(pub u32);

        impl $name {
            pub fn index(self) -> usize {
                self.0 as usize
            }
        }
    };
}

id!(
    /// An index into [`Program::tys`].
    Ty
);
id!(
    /// An index into [`Program::types`].
    TypeId
);
id!(
    /// An index into [`Program::consts`].
    ConstId
);
id!(
    /// An index into [`Program::fns`].
    FnId
);
id!(
    /// An index into [`Program::actions`].
    ActionId
);
id!(
    /// An index into the `locals` of the [`Function`], [`Action`], [`Const`], [`Property`] or
    /// [`Fairness`] the expression is in.
    LocalId
);

/// Where something is in the source: byte offsets into [`Program::files`]`[file]`.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub struct Span {
    pub file: u32,
    pub lo: u32,
    pub hi: u32,
}

/// A type. Every type but [`Type::Int`], [`Type::Nat`] and [`Type::Seq`] has finitely many
/// values once the constants are known, and a [`Type::Set`] or [`Type::Map`] of finite types is
/// finite too.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Hash)]
pub enum Type {
    Bool,
    /// A 64-bit signed integer. Overflow is an error.
    Int,
    /// The integers `lo..=hi`, both ends included and both constants. A range is an `Int` with
    /// a bound: arithmetic on it gives `Int`, and the bound is checked where RFD0001 says types
    /// are checked (every reached state).
    Range {
        lo: ConstId,
        hi: ConstId,
    },
    /// A natural number: an integer `>= 0`, with no upper bound in the language (RFD0018). Its
    /// values are [`Value::Int`]s, and a `Nat` is an `Int` wherever an `Int` is expected.
    ///
    /// In a program from the front end no value of this type is negative: an `Int` becomes a
    /// `Nat` only through [`Builtin::ToNat`], which fails on a negative integer, or as a literal
    /// the front end saw is `>= 0`, or as `+`, `*`, `/` or `%` of two `Nat`s. A backend may rely
    /// on it. `spock check` holds a `Nat` in 64 bits, as an `Int`, so one above `i64::MAX` is an
    /// overflow error there; `spock prove` and `--symbolic` reason about every natural number.
    Nat,
    /// A struct, a variant or an atom type of [`Program::types`].
    Def(TypeId),
    Set(Ty),
    /// A finite map: a function from a finite set of keys of the first type to values of the
    /// second. Its keys are any subset of the key type, so a map can grow and shrink.
    Map(Ty, Ty),
    /// A finite sequence, indexed from 0.
    Seq(Ty),
    Tuple(Vec<Ty>),
    /// A nominal machine integer, distinct even from an Int or a range with the same bounds.
    BitVec(bitvec::BitVecType),
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct TypeDef {
    pub name: String,
    pub kind: TypeDefKind,
    pub span: Span,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub enum TypeDefKind {
    /// Fields in the order they are declared.
    Struct(Vec<Field>),
    /// Constructors in the order they are declared. A constructor's index is its position.
    Variant(Vec<Ctor>),
    /// An abstract type (`type Proc;`) and the atoms the model gave it (`type Proc = {a, b};`),
    /// in the model's order. An atom's index is its position.
    Atoms(Vec<String>),
    /// An unbound abstract type (`type RM;`) for symbolic checking or inductive proofs
    /// (`spock prove` / `spock check --symbolic`, RFD0009).
    Abstract,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct Field {
    pub name: String,
    pub ty: Ty,
    pub span: Span,
}

/// A constructor of a variant. Its payload is its fields, in order. A positional payload
/// (`Some(T)`) has fields named `0`, `1`, and so on; a constructor without a payload has none.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct Ctor {
    pub name: String,
    pub fields: Vec<Field>,
    pub span: Span,
}

/// A constant: a module's `const N: Int;` with the value the model gave it (or `None` when left
/// unbound for `spock prove` / `spock check --symbolic`), or a constant the front end made, such
/// as the bounds of a range. Its value may use earlier constants but no state.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct Const {
    pub name: String,
    pub ty: Ty,
    pub locals: Vec<Local>,
    pub value: Option<Expr>,
    pub span: Span,
}

/// A variable of a body: a parameter, a `let`, or a binder of a quantifier, a `choose`, a
/// comprehension, a pattern or a step.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct Local {
    pub name: String,
    pub ty: Ty,
    pub span: Span,
}

/// A pure function: `fn f(params) -> T { body }`, or a lifted closure. It may be recursive.
/// A method's first parameter is `self`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct Function {
    pub name: String,
    /// The parameters are `locals[0..params]`.
    pub params: u32,
    pub locals: Vec<Local>,
    pub ret: Ty,
    pub body: Expr,
    /// Whether the function can call itself, directly or through other functions. Actions
    /// can't: the front end rejects an action that binds itself.
    pub recursive: bool,
    pub span: Span,
}

/// An action: `action f(params) -> State { body }`. Its successors are the states its body
/// yields, none or many. An `init` action has no `self`; any other has `self: State` first.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct Action {
    pub name: String,
    /// The parameters are `locals[0..params]`.
    pub params: u32,
    pub locals: Vec<Local>,
    pub body: Step,
    pub span: Span,
}

/// The body of an action: a tree of choices whose leaves yield states or stop.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub enum Step {
    /// Yield one successor. The model's `init` and `next`, and the actions they bind, yield
    /// values of the state type. An action of another struct, such as the one a refinement
    /// checks `enabled` of, yields values of its `self`'s type.
    Yield(Expr),
    /// Yield nothing: the action is not enabled on this path.
    Stop,
    Let {
        local: LocalId,
        value: Expr,
        then: Box<Step>,
    },
    /// One branch for each element of `domain`, with `local` bound to it. An empty domain has
    /// no branches.
    OneOf {
        local: LocalId,
        domain: Domain,
        then: Box<Step>,
    },
    /// Every branch: the successors are all of theirs.
    Any(Vec<Step>),
    If {
        cond: Expr,
        then: Box<Step>,
        otherwise: Box<Step>,
    },
    /// The first arm whose pattern matches. The front end checks that the arms cover every
    /// value; in a program that isn't from it, no arm matching is an error at the scrutinee.
    Match {
        scrutinee: Expr,
        arms: Vec<(Pattern, Step)>,
    },
    /// One branch for each successor of `action(args)`, with `local` bound to it.
    /// `self.a(x)` in tail position is a bind whose `then` yields `local`.
    Bind {
        local: LocalId,
        action: ActionId,
        args: Vec<Expr>,
        then: Box<Step>,
    },
    /// One choice with a positive-probability outcome for each element of the set.
    /// An empty set disables the choice. The result is a state, not a continuation
    /// that can discard outcomes or introduce another scheduler decision.
    Random {
        local: LocalId,
        domain: Domain,
        outcome: Expr,
    },
}

/// What a quantifier, `choose`, comprehension or [`Step::OneOf`] ranges over.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub enum Domain {
    /// The elements of a set.
    Set(Expr),
    /// Every value of a finite type: `all p: Proc { .. }`.
    Type(Ty),
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct Expr {
    pub kind: ExprKind,
    pub ty: Ty,
    pub span: Span,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub enum ExprKind {
    Bool(bool),
    Int(i64),
    /// An atom of an atom type, by index.
    Atom(TypeId, u32),
    Const(ConstId),
    Local(LocalId),
    /// A struct's field, by index.
    Field(Box<Expr>, u32),
    /// A tuple's component, by index.
    Component(Box<Expr>, u32),
    /// `map[key]`, an error if `key` isn't a key, or `seq[i]`, an error if `i` is out of range.
    Index(Box<Expr>, Box<Expr>),
    Unary(UnOp, Box<Expr>),
    Binary(BinOp, Box<Expr>, Box<Expr>),
    Builtin(Builtin, Vec<Expr>),
    Call(FnId, Vec<Expr>),
    If {
        cond: Box<Expr>,
        then: Box<Expr>,
        otherwise: Box<Expr>,
    },
    /// The first arm whose pattern matches. The front end checks that the arms cover every
    /// value; in a program that isn't from it, no arm matching is an error at the scrutinee.
    Match {
        scrutinee: Box<Expr>,
        arms: Vec<(Pattern, Expr)>,
    },
    Let {
        local: LocalId,
        value: Box<Expr>,
        body: Box<Expr>,
    },
    /// A struct with every field, in the declared order.
    Struct(TypeId, Vec<Expr>),
    /// A variant's constructor, by index, with its payload in order.
    Ctor(TypeId, u32, Vec<Expr>),
    Tuple(Vec<Expr>),
    Set(Vec<Expr>),
    Seq(Vec<Expr>),
    /// A map from its keys to its values. A key given twice is an error.
    Map(Vec<(Expr, Expr)>),
    /// `base` with each path replaced, in order: `S { ..base, f: v }`, `m.update(k, v)` or
    /// `s.update(i, v)`, with an update of a part of what they replace as a longer path,
    /// `[k].f`. A map key that isn't there is added.
    Update {
        base: Box<Expr>,
        updates: Vec<(Vec<PathStep>, Expr)>,
    },
    /// `all` (`exists == false`) or `any` (`exists == true`) over every combination of the
    /// binders' domains. A later domain may use earlier binders.
    Quant {
        exists: bool,
        binders: Vec<(LocalId, Domain)>,
        body: Box<Expr>,
    },
    /// The least element of `domain`, in spock's value order, for which `body` holds; an error
    /// if there is none.
    Choose {
        local: LocalId,
        domain: Box<Domain>,
        body: Box<Expr>,
    },
    /// `{ value for binders if filter }`: the set of `value` for every combination for which
    /// `filter` holds.
    SetOf {
        binders: Vec<(LocalId, Domain)>,
        filter: Option<Box<Expr>>,
        value: Box<Expr>,
    },
    /// `{ local -> value for local in domain }`: the map from each element to its value.
    MapOf {
        local: LocalId,
        domain: Box<Domain>,
        value: Box<Expr>,
    },
    /// Whether `action(args)` has a successor.
    Enabled(ActionId, Vec<Expr>),
    /// A checked literal including its signedness and width, with all 64 bits intact.
    BitVec(bitvec::BitVec),
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub enum PathStep {
    Field(u32),
    Component(u32),
    /// A map key or a sequence index.
    Index(Expr),
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum UnOp {
    Not,
    Neg,
}

/// `And`, `Or` and `Implies` evaluate their right side only when they need it. Arithmetic is
/// on `Int`; overflow and division by zero are errors. `Div` rounds toward zero and `Rem` has
/// the sign of the dividend, as in Rust.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum BinOp {
    And,
    Or,
    Implies,
    /// Any two values of the same type.
    Eq,
    Ne,
    /// Integers only.
    Lt,
    Le,
    Gt,
    Ge,
    Add,
    Sub,
    Mul,
    Div,
    Rem,
    /// Sets: `|`, `&` and `-`.
    Union,
    Intersect,
    Diff,
    /// `x in s`.
    In,
    /// `s <= t` on sets: every element of `s` is in `t`.
    Subset,
    /// `a ++ b` on sequences.
    Concat,
}

/// The built-in functions. Each lists its arguments.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Builtin {
    /// `(set | seq | map) -> Int`: the number of elements or keys.
    Len,
    /// `map -> Set<K>`.
    Keys,
    /// `(map, key) -> Bool`.
    HasKey,
    /// `(map, key) -> map`: without that key.
    Remove,
    /// `(lo: Int, hi: Int) -> Set<Int>`: `lo..=hi`.
    RangeSet,
    /// `(lo: Int, hi: Int) -> Set<Int>`: `lo..hi` (empty when `lo >= hi`, including `hi == i64::MIN`).
    RangeSetExcl,
    /// `Set<Set<T>> -> Set<T>`.
    UnionAll,
    /// `Set<T> -> Set<Set<T>>`.
    Subsets,
    /// `(Set<K>, Set<V>) -> Set<Map<K, V>>`: every map whose keys are exactly the first set.
    Maps,
    /// `(seq, T) -> seq`: `x` appended.
    Push,
    /// `Seq<T> -> T`, an error if it is empty.
    Head,
    /// `Seq<T> -> Seq<T>`, an error if it is empty.
    Tail,
    /// `(seq, from: Int, to: Int) -> seq`: the elements `from..to`.
    Slice,
    /// `Seq<T> -> Set<T>`.
    Elements,
    /// `Set<Int> -> Int`, an error if empty. Of a `Set<Nat>`, a `Nat`.
    Min,
    Max,
    /// `Int -> Nat`: the same integer, an evaluation error if it is negative. The only way the
    /// front end turns an `Int` it can't see is natural into a `Nat` (RFD0018).
    ToNat,
    /// Arithmetic, order, bits or an explicit checked conversion on machine integers.
    BitVec(bitvec::BvOp),
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub enum Pattern {
    Wild,
    Bind(LocalId),
    Bool(bool),
    Int(i64),
    Atom(TypeId, u32),
    /// A constructor and patterns for its payload, in order.
    Ctor(TypeId, u32, Vec<Pattern>),
    Tuple(Vec<Pattern>),
    /// Alternatives, which bind the same locals.
    Or(Vec<Pattern>),
    BitVec(bitvec::BitVec),
}

/// What a model checks. The functions it names have these shapes, which
/// [`Program::validate`] checks:
/// - `init`: an action without parameters.
/// - `next`: an action whose only parameter is `self: State`.
/// - assumptions: `fn() -> Bool`.
/// - invariants and constraints: `fn(self: State) -> Bool`.
/// - step properties and step constraints: `fn(self: State, next: State) -> Bool`.
/// - `view`: `fn(self: State) -> T`.
/// - `terminal`: `fn(self: State) -> Bool`, only when `deadlock` is true.
/// - `hidden`: actions with `self: State`, but `init` and `next`.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
pub struct Model {
    pub name: String,
    pub init: ActionId,
    pub next: ActionId,
    /// The actions of `next` a system doesn't log, as a lost message: when the engine checks
    /// a trace, any number of their steps may come between two lines (RFD0008). Checking the
    /// model ignores them.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub hidden: Vec<ActionId>,
    /// TLA+'s `ASSUME`: functions of the constants alone, each true, checked in this order
    /// before the initial states. A model whose `init` yields nothing checks only these.
    pub assumptions: Vec<FnId>,
    /// Must hold in every state found, in this order.
    pub invariants: Vec<FnId>,
    /// Inductive invariant conjuncts proved by `spock prove` (RFD0009): `Init => Ind`,
    /// `Ind /\ Next => Ind'`, and `Ind => invariants`. When empty, `spock prove` uses
    /// `invariants` directly.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub inductive: Vec<FnId>,
    /// Must hold for every step `(s, t)` found, to a new state or not: TLA+'s `[][P]_vars`.
    pub step_properties: Vec<FnId>,
    /// A state that fails one, initial or a successor, is checked but not counted or
    /// explored, as with TLC's `CONSTRAINT`. A state whose successors all fail is not a
    /// deadlock.
    pub constraints: Vec<FnId>,
    /// The successor of a step that fails one is checked, and the step's step properties,
    /// but the successor isn't counted or explored, as with TLC's `ACTION_CONSTRAINT`.
    pub step_constraints: Vec<FnId>,
    pub properties: Vec<Property>,
    pub fairness: Vec<Fairness>,
    /// Atom types whose atoms can be permuted without changing any answer.
    pub symmetry: Vec<TypeId>,
    /// States with equal views are the same state.
    pub view: Option<FnId>,
    /// Whether a state where `next` has no successor, before constraints, is an error.
    pub deadlock: bool,
    /// When `deadlock` is true, a state with no successor where this `fn(self: State) -> Bool`
    /// holds is a valid terminal state, not a deadlock (and stutters for liveness).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub terminal: Option<FnId>,
    pub span: Span,
}

/// A temporal property: `always(..)`, `eventually(..)` and `leads_to(..)` of state and step
/// predicates, which must hold on every behavior that satisfies the model's fairness. A step
/// predicate has `always`, `eventually` or `leads_to` around it, through any `!`, `&&`, `||`,
/// `==>` and quantifiers: it is TLA+'s `[A]_state` under `always` and `<<A>>_state` under
/// `eventually`, as the nearest one says once negations are pushed to the predicates.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct Property {
    pub name: String,
    /// The binders of [`Temporal::All`] and [`Temporal::Any`].
    pub locals: Vec<Local>,
    pub formula: Temporal,
    pub span: Span,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub enum Temporal {
    /// `pred(state, args)`: a `fn(self: State, ..) -> Bool` of the current state. The args are
    /// expressions over the property's locals.
    State(FnId, Vec<Expr>),
    /// `pred(state, next, args)`: a `fn(self: State, next: State, ..) -> Bool` of a step.
    Step(FnId, Vec<Expr>),
    Not(Box<Temporal>),
    And(Vec<Temporal>),
    Or(Vec<Temporal>),
    Implies(Box<Temporal>, Box<Temporal>),
    Always(Box<Temporal>),
    Eventually(Box<Temporal>),
    /// `leads_to(p, q)`: TLA+'s `p ~> q`.
    LeadsTo(Box<Temporal>, Box<Temporal>),
    /// For every element of a constant domain.
    All(LocalId, Domain, Box<Temporal>),
    Any(LocalId, Domain, Box<Temporal>),
    /// A state formula of branching time, checked at every initial state. Only at the root:
    /// its path quantifiers do not range over the enclosing path of an LTL formula.
    Branch(Box<BranchFormula>),
    /// A closed history predicate. Currently supported only directly under a whole-property
    /// `Always`. It is not a state predicate: the same state can have different histories.
    Past(Box<PastFormula>),
    /// A whole-property question about reaching a closed state predicate on the MDP.
    Probability(ProbabilityOp, FnId),
}

/// `weakly_fair(..)` or `strongly_fair(..)` of an action, for every combination of the binders'
/// constant domains: TLA+'s `\A p \in P: WF_vars(A(p))`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct Fairness {
    pub strong: bool,
    pub locals: Vec<Local>,
    pub binders: Vec<(LocalId, Domain)>,
    /// The action, applied to the state and to `args`, which are expressions over the binders.
    pub action: ActionId,
    pub args: Vec<Expr>,
    /// What a step of the action must change to count: a `fn(self: State) -> T`. Without one,
    /// any step that changes the state counts.
    pub changes: Option<FnId>,
    pub span: Span,
}

impl Step {
    /// Preorder, without recursing even on long chains of action statements.
    pub fn nodes(&self) -> impl Iterator<Item = &Step> {
        let mut todo = vec![self];
        std::iter::from_fn(move || {
            let step = todo.pop()?;
            match step {
                Step::Let { then, .. } | Step::OneOf { then, .. } | Step::Bind { then, .. } => {
                    todo.push(then);
                }
                Step::Any(arms) => todo.extend(arms.iter().rev()),
                Step::Match { arms, .. } => todo.extend(arms.iter().rev().map(|(_, arm)| arm)),
                Step::If { then, otherwise, .. } => {
                    todo.push(otherwise);
                    todo.push(then);
                }
                Step::Random { .. } | Step::Stop | Step::Yield(_) => {}
            }
            Some(step)
        })
    }

    /// Calls `expr` on every expression in the step, as [`Expr::visit`] does, and `bind` on the
    /// action of every [`Step::Bind`].
    pub fn visit(&self, expr: &mut dyn FnMut(&Expr), bind: &mut dyn FnMut(ActionId)) {
        for step in self.nodes() {
            match step {
                Step::Yield(e) => e.visit(expr),
                Step::Stop | Step::Any(_) => {}
                Step::Let { value, .. } => value.visit(expr),
                Step::OneOf { domain, .. } | Step::Random { domain, .. } => {
                    if let Domain::Set(set) = domain {
                        set.visit(expr);
                    }
                    if let Step::Random { outcome, .. } = step {
                        outcome.visit(expr);
                    }
                }
                Step::If { cond, .. } => cond.visit(expr),
                Step::Match { scrutinee, .. } => scrutinee.visit(expr),
                Step::Bind { action, args, .. } => {
                    bind(*action);
                    args.iter().for_each(|a| a.visit(expr));
                }
            }
        }
    }
}

impl Expr {
    /// Calls `f` on this expression and every expression inside it, outside in.
    pub fn visit(&self, f: &mut dyn FnMut(&Expr)) {
        // Explicit stack with children pushed in reverse so visit order matches recursion
        // without consuming machine stack on long expression chains.
        let mut todo = vec![self];
        while let Some(e) = todo.pop() {
            f(e);
            let at = todo.len();
            e.children(&mut |c| todo.push(c));
            todo[at..].reverse();
        }
    }

    /// Calls `f` on each expression directly inside this one, in order.
    fn children<'a>(&'a self, f: &mut dyn FnMut(&'a Expr)) {
        fn domain<'a>(d: &'a Domain, f: &mut dyn FnMut(&'a Expr)) {
            if let Domain::Set(set) = d {
                f(set);
            }
        }
        match &self.kind {
            ExprKind::Bool(_)
            | ExprKind::Int(_)
            | ExprKind::BitVec(_)
            | ExprKind::Atom(..)
            | ExprKind::Const(_)
            | ExprKind::Local(_) => {}
            ExprKind::Field(a, _) | ExprKind::Component(a, _) | ExprKind::Unary(_, a) => f(a),
            ExprKind::Index(a, b) | ExprKind::Binary(_, a, b) => {
                f(a);
                f(b);
            }
            ExprKind::Builtin(_, args)
            | ExprKind::Call(_, args)
            | ExprKind::Struct(_, args)
            | ExprKind::Ctor(_, _, args)
            | ExprKind::Tuple(args)
            | ExprKind::Set(args)
            | ExprKind::Seq(args)
            | ExprKind::Enabled(_, args) => args.iter().for_each(f),
            ExprKind::If { cond, then, otherwise } => {
                f(cond);
                f(then);
                f(otherwise);
            }
            ExprKind::Match { scrutinee, arms } => {
                f(scrutinee);
                arms.iter().for_each(|(_, arm)| f(arm));
            }
            ExprKind::Let { value, body, .. } => {
                f(value);
                f(body);
            }
            ExprKind::Map(pairs) => pairs.iter().for_each(|(k, v)| {
                f(k);
                f(v);
            }),
            ExprKind::Update { base, updates } => {
                f(base);
                for (path, value) in updates {
                    for step in path {
                        if let PathStep::Index(key) = step {
                            f(key);
                        }
                    }
                    f(value);
                }
            }
            ExprKind::Quant { binders, body, .. } => {
                binders.iter().for_each(|(_, d)| domain(d, f));
                f(body);
            }
            ExprKind::SetOf { binders, filter, value } => {
                binders.iter().for_each(|(_, d)| domain(d, f));
                if let Some(filter) = filter {
                    f(filter);
                }
                f(value);
            }
            ExprKind::Choose { domain: d, body: value, .. }
            | ExprKind::MapOf { domain: d, value, .. } => {
                domain(d, f);
                f(value);
            }
        }
    }

    /// Calls `f` on every constant this expression uses.
    pub fn consts(&self, f: &mut impl FnMut(ConstId)) {
        self.visit(&mut |e| {
            if let ExprKind::Const(id) = e.kind {
                f(id);
            }
        });
    }
}

impl Program {
    pub fn ty(&self, ty: Ty) -> &Type {
        &self.tys[ty.index()]
    }

    pub fn def(&self, id: TypeId) -> &TypeDef {
        &self.types[id.index()]
    }

    /// The fields of the state struct.
    pub fn state_fields(&self) -> &[Field] {
        match &self.def(self.state).kind {
            TypeDefKind::Struct(fields) => fields,
            _ => &[],
        }
    }

    /// Whether the values of `ty` can be listed, as a [`Domain::Type`] needs: it has no `Int`,
    /// `Nat` or `Seq`, also inside sets, maps, tuples and named types, and no named type in it
    /// contains itself. Full bit-vector type enumeration is not implemented; use an explicit set.
    pub fn finite(&self, ty: Ty) -> bool {
        fn finite(p: &Program, ty: Ty, open: &mut Vec<TypeId>) -> bool {
            match p.ty(ty) {
                Type::Bool | Type::Range { .. } => true,
                Type::Int | Type::Nat | Type::Seq(_) | Type::BitVec(_) => false,
                Type::Set(t) => finite(p, *t, open),
                Type::Map(k, v) => finite(p, *k, open) && finite(p, *v, open),
                Type::Tuple(items) => items.iter().all(|t| finite(p, *t, open)),
                Type::Def(id) => {
                    if open.contains(id) {
                        return false;
                    }
                    open.push(*id);
                    let fields: Vec<Ty> = match &p.def(*id).kind {
                        TypeDefKind::Atoms(_) | TypeDefKind::Abstract => Vec::new(),
                        TypeDefKind::Struct(fields) => fields.iter().map(|f| f.ty).collect(),
                        TypeDefKind::Variant(ctors) => {
                            ctors.iter().flat_map(|c| &c.fields).map(|f| f.ty).collect()
                        }
                    };
                    let all = fields.into_iter().all(|t| finite(p, t, open));
                    open.pop();
                    all
                }
            }
        }
        finite(self, ty, &mut Vec::new())
    }

    /// Calls `f` on every constant the values of `ty` depend on: the bounds of its ranges,
    /// also inside sets, maps, sequences, tuples and named types. Listing the values of a type
    /// needs these constants first.
    pub fn ty_consts(&self, ty: Ty, f: &mut impl FnMut(ConstId)) {
        fn walk(p: &Program, ty: Ty, f: &mut impl FnMut(ConstId), seen: &mut Vec<TypeId>) {
            match p.ty(ty) {
                Type::Bool | Type::Int | Type::Nat | Type::BitVec(_) => {}
                Type::Range { lo, hi } => {
                    f(*lo);
                    f(*hi);
                }
                Type::Set(t) | Type::Seq(t) => walk(p, *t, f, seen),
                Type::Map(k, v) => {
                    walk(p, *k, f, seen);
                    walk(p, *v, f, seen);
                }
                Type::Tuple(items) => items.iter().for_each(|t| walk(p, *t, f, seen)),
                Type::Def(id) => {
                    if seen.contains(id) {
                        return;
                    }
                    seen.push(*id);
                    match &p.def(*id).kind {
                        TypeDefKind::Atoms(_) | TypeDefKind::Abstract => {}
                        TypeDefKind::Struct(fields) => {
                            fields.iter().for_each(|field| walk(p, field.ty, f, seen))
                        }
                        TypeDefKind::Variant(ctors) => ctors
                            .iter()
                            .flat_map(|c| &c.fields)
                            .for_each(|field| walk(p, field.ty, f, seen)),
                    }
                }
            }
        }
        walk(self, ty, f, &mut Vec::new())
    }

    /// An action that reaches itself through the actions it takes steps of ([`Step::Bind`]) or
    /// asks about ([`ExprKind::Enabled`]), directly or through the functions it calls. The
    /// engine inlines actions, so a valid program has none; functions may recurse.
    pub fn recursive_action(&self) -> Option<ActionId> {
        // Actions are nodes 0..A, and functions A.. after them.
        let actions = self.actions.len();
        let mut edges = vec![Vec::new(); actions + self.fns.len()];
        let refs = |e: &Expr, out: &mut Vec<usize>| match &e.kind {
            ExprKind::Call(f, _) => out.push(actions + f.index()),
            ExprKind::Enabled(a, _) => out.push(a.index()),
            _ => {}
        };
        for (i, action) in self.actions.iter().enumerate() {
            let (mut used, mut stepped) = (Vec::new(), Vec::new());
            action.body.visit(&mut |e| refs(e, &mut used), &mut |a| stepped.push(a.index()));
            edges[i] = used.into_iter().chain(stepped).collect();
        }
        for (i, f) in self.fns.iter().enumerate() {
            let out = &mut edges[actions + i];
            f.body.visit(&mut |e| refs(e, out));
        }
        (0..actions)
            .find(|&start| {
                let mut seen = vec![false; edges.len()];
                let mut todo = edges[start].clone();
                while let Some(node) = todo.pop() {
                    if node == start {
                        return true;
                    }
                    if node < seen.len() && !std::mem::replace(&mut seen[node], true) {
                        todo.extend(&edges[node]);
                    }
                }
                false
            })
            .map(|i| ActionId(i as u32))
    }

    /// Whether a backend must support [`Type::Nat`]. Every `Nat` value, and every
    /// [`Builtin::ToNat`], has the type, so the type table says.
    pub fn uses_nat(&self) -> bool {
        self.tys.contains(&Type::Nat)
    }

    /// The [`Ty`] of `ty`, added if it is new.
    pub fn intern(&mut self, ty: Type) -> Ty {
        match self.tys.iter().position(|t| *t == ty) {
            Some(i) => Ty(i as u32),
            None => {
                self.tys.push(ty);
                Ty(self.tys.len() as u32 - 1)
            }
        }
    }

    /// `ty` as spock writes it: `Map<Proc, Set<Int>>`.
    pub fn show(&self, ty: Ty) -> String {
        struct Show<'p>(&'p Program, Ty);
        impl fmt::Display for Show<'_> {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                let Show(program, ty) = *self;
                match program.ty(ty) {
                    Type::Bool => write!(f, "Bool"),
                    Type::Int => write!(f, "Int"),
                    Type::Nat => write!(f, "Nat"),
                    Type::BitVec(ty) => write!(f, "{ty}"),
                    Type::Range { lo, hi } => write!(
                        f,
                        "{}..={}",
                        program.consts[lo.index()].name,
                        program.consts[hi.index()].name
                    ),
                    Type::Def(id) => write!(f, "{}", program.def(*id).name),
                    Type::Set(t) => write!(f, "Set<{}>", Show(program, *t)),
                    Type::Map(k, v) => {
                        write!(f, "Map<{}, {}>", Show(program, *k), Show(program, *v))
                    }
                    Type::Seq(t) => write!(f, "Seq<{}>", Show(program, *t)),
                    Type::Tuple(items) => {
                        write!(f, "(")?;
                        for (i, t) in items.iter().enumerate() {
                            if i > 0 {
                                write!(f, ", ")?;
                            }
                            write!(f, "{}", Show(program, *t))?;
                        }
                        write!(f, ")")
                    }
                }
            }
        }
        Show(self, ty).to_string()
    }
}

enum DropItem {
    Temporal(Temporal),
    Branch(BranchFormula),
    Past(PastFormula),
    Expr(Expr),
    Step(Step),
    Pattern(Pattern),
}

fn push_domain(work: &mut Vec<DropItem>, domain: Domain) {
    if let Domain::Set(set) = domain {
        work.push(DropItem::Expr(set));
    }
}

fn drain_ir_expr(work: &mut Vec<DropItem>, kind: ExprKind) {
    match kind {
        ExprKind::Bool(_)
        | ExprKind::Int(_)
        | ExprKind::BitVec(_)
        | ExprKind::Atom(..)
        | ExprKind::Const(_)
        | ExprKind::Local(_) => {}
        ExprKind::Field(a, _) | ExprKind::Component(a, _) | ExprKind::Unary(_, a) => {
            work.push(DropItem::Expr(*a));
        }
        ExprKind::Index(a, b) | ExprKind::Binary(_, a, b) => {
            work.push(DropItem::Expr(*a));
            work.push(DropItem::Expr(*b));
        }
        ExprKind::Builtin(_, args)
        | ExprKind::Call(_, args)
        | ExprKind::Struct(_, args)
        | ExprKind::Ctor(_, _, args)
        | ExprKind::Tuple(args)
        | ExprKind::Set(args)
        | ExprKind::Seq(args)
        | ExprKind::Enabled(_, args) => {
            work.extend(args.into_iter().map(DropItem::Expr));
        }
        ExprKind::If { cond, then, otherwise } => {
            work.push(DropItem::Expr(*cond));
            work.push(DropItem::Expr(*then));
            work.push(DropItem::Expr(*otherwise));
        }
        ExprKind::Match { scrutinee, arms } => {
            work.push(DropItem::Expr(*scrutinee));
            for (pat, arm) in arms {
                work.push(DropItem::Pattern(pat));
                work.push(DropItem::Expr(arm));
            }
        }
        ExprKind::Let { value, body, .. } => {
            work.push(DropItem::Expr(*value));
            work.push(DropItem::Expr(*body));
        }
        ExprKind::Map(pairs) => {
            for (k, v) in pairs {
                work.push(DropItem::Expr(k));
                work.push(DropItem::Expr(v));
            }
        }
        ExprKind::Update { base, updates } => {
            work.push(DropItem::Expr(*base));
            for (path, value) in updates {
                for step in path {
                    if let PathStep::Index(key) = step {
                        work.push(DropItem::Expr(key));
                    }
                }
                work.push(DropItem::Expr(value));
            }
        }
        ExprKind::Quant { binders, body, .. } => {
            for (_, d) in binders {
                push_domain(work, d);
            }
            work.push(DropItem::Expr(*body));
        }
        ExprKind::SetOf { binders, filter, value } => {
            for (_, d) in binders {
                push_domain(work, d);
            }
            if let Some(filter) = filter {
                work.push(DropItem::Expr(*filter));
            }
            work.push(DropItem::Expr(*value));
        }
        ExprKind::Choose { domain, body, .. } | ExprKind::MapOf { domain, value: body, .. } => {
            push_domain(work, *domain);
            work.push(DropItem::Expr(*body));
        }
    }
}

fn drain_ir_step(work: &mut Vec<DropItem>, step: Step) {
    match step {
        Step::Yield(e) => work.push(DropItem::Expr(e)),
        Step::Random { domain, outcome, .. } => {
            push_domain(work, domain);
            work.push(DropItem::Expr(outcome));
        }
        Step::Stop => {}
        Step::Let { value, then, .. } => {
            work.push(DropItem::Expr(value));
            work.push(DropItem::Step(*then));
        }
        Step::OneOf { domain, then, .. } => {
            push_domain(work, domain);
            work.push(DropItem::Step(*then));
        }
        Step::Any(branches) => work.extend(branches.into_iter().map(DropItem::Step)),
        Step::If { cond, then, otherwise } => {
            work.push(DropItem::Expr(cond));
            work.push(DropItem::Step(*then));
            work.push(DropItem::Step(*otherwise));
        }
        Step::Match { scrutinee, arms } => {
            work.push(DropItem::Expr(scrutinee));
            for (pat, arm) in arms {
                work.push(DropItem::Pattern(pat));
                work.push(DropItem::Step(arm));
            }
        }
        Step::Bind { args, then, .. } => {
            work.extend(args.into_iter().map(DropItem::Expr));
            work.push(DropItem::Step(*then));
        }
    }
}

impl Drop for Program {
    fn drop(&mut self) {
        // Dismantle deep `Expr`, `Step` and `Pattern` trees iteratively so dropping a `Program`
        // uses O(1) call stack on both native threads and WebKit Workers.
        let mut work = Vec::new();
        for c in self.consts.drain(..) {
            if let Some(e) = c.value {
                work.push(DropItem::Expr(e));
            }
        }
        for f in self.fns.drain(..) {
            work.push(DropItem::Expr(f.body));
        }
        for a in self.actions.drain(..) {
            work.push(DropItem::Step(a.body));
        }
        for prop in self.model.properties.drain(..) {
            work.push(DropItem::Temporal(prop.formula));
        }
        drain(work);
    }
}

/// Drops `step` in a loop, as a `Program` drops its trees: a tree's drop glue takes a frame of
/// the call stack for each level, and its lets, `require`s and `else if`s nest as deep as the
/// spec writes them. For a step that lives outside a `Program`, as the engine's copy of an
/// action's body.
pub fn drop_step(step: Step) {
    drain(vec![DropItem::Step(step)]);
}

/// Drops the trees in `work`, and theirs, without recursion.
fn drain(mut work: Vec<DropItem>) {
    while let Some(item) = work.pop() {
        match item {
            DropItem::Past(p) => p.into_children(|child| work.push(DropItem::Past(child))),
            DropItem::Branch(formula) => match formula {
                BranchFormula::State(_) => {}
                BranchFormula::Not(p) | BranchFormula::Paths(_, p) => {
                    work.push(DropItem::Branch(*p));
                }
                BranchFormula::And(p, q)
                | BranchFormula::Or(p, q)
                | BranchFormula::Implies(p, q) => {
                    work.push(DropItem::Branch(*p));
                    work.push(DropItem::Branch(*q));
                }
            },
            DropItem::Temporal(formula) => match formula {
                Temporal::Branch(p) => work.push(DropItem::Branch(*p)),
                Temporal::Past(p) => work.push(DropItem::Past(*p)),
                Temporal::Probability(..) => {}
                Temporal::State(_, args) | Temporal::Step(_, args) => {
                    work.extend(args.into_iter().map(DropItem::Expr));
                }
                Temporal::Not(p) | Temporal::Always(p) | Temporal::Eventually(p) => {
                    work.push(DropItem::Temporal(*p));
                }
                Temporal::Implies(p, q) | Temporal::LeadsTo(p, q) => {
                    work.push(DropItem::Temporal(*p));
                    work.push(DropItem::Temporal(*q));
                }
                Temporal::And(ps) | Temporal::Or(ps) => {
                    work.extend(ps.into_iter().map(DropItem::Temporal));
                }
                Temporal::All(_, d, p) | Temporal::Any(_, d, p) => {
                    push_domain(&mut work, d);
                    work.push(DropItem::Temporal(*p));
                }
            },
            DropItem::Expr(e) => drain_ir_expr(&mut work, e.kind),
            DropItem::Step(s) => drain_ir_step(&mut work, s),
            DropItem::Pattern(p) => match p {
                Pattern::Wild
                | Pattern::Bool(_)
                | Pattern::Int(_)
                | Pattern::BitVec(_)
                | Pattern::Bind(_)
                | Pattern::Atom(..) => {}
                Pattern::Ctor(_, _, items) | Pattern::Tuple(items) | Pattern::Or(items) => {
                    work.extend(items.into_iter().map(DropItem::Pattern));
                }
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn int_expr(n: i64) -> Expr {
        Expr { kind: ExprKind::Int(n), ty: Ty(1), span: Span { file: 0, lo: 0, hi: 0 } }
    }

    #[test]
    fn expr_visit_preserves_preorder_and_uses_no_call_stack() {
        let leaf = |n| Box::new(int_expr(n));
        let span = Span { file: 0, lo: 0, hi: 0 };
        let tree = Expr {
            kind: ExprKind::If {
                cond: leaf(1),
                then: Box::new(Expr {
                    kind: ExprKind::Binary(BinOp::Add, leaf(2), leaf(3)),
                    ty: Ty(1),
                    span,
                }),
                otherwise: leaf(4),
            },
            ty: Ty(1),
            span,
        };
        let mut seen = Vec::new();
        tree.visit(&mut |e| {
            if let ExprKind::Int(n) = e.kind {
                seen.push(n);
            }
        });
        assert_eq!(seen, vec![1, 2, 3, 4]);

        std::thread::Builder::new()
            .stack_size(64 * 1024)
            .spawn(move || {
                let mut cur = int_expr(0);
                for i in 1..=100_000 {
                    cur = Expr {
                        kind: ExprKind::Binary(BinOp::Add, Box::new(cur), Box::new(int_expr(i))),
                        ty: Ty(1),
                        span,
                    };
                }
                let mut count = 0usize;
                let mut last = -1i64;
                cur.visit(&mut |e| {
                    count += 1;
                    if let ExprKind::Int(n) = e.kind {
                        assert_eq!(n, last + 1);
                        last = n;
                    }
                });
                assert_eq!(count, 200_001);
                assert_eq!(last, 100_000);
                // Dismantle iteratively so `Box<Expr>`'s derived Drop doesn't recurse on 64 KiB.
                while let ExprKind::Binary(_, l, _) = cur.kind {
                    cur = *l;
                }
            })
            .expect("spawn 64 KiB thread")
            .join()
            .expect("visit 100k chain without overflow");
    }

    #[test]
    fn drop_step_uses_no_call_stack() {
        // An action's lets, each with a deep expression, in `else if`s: its drop glue would take
        // frames for every level of both.
        let span = Span { file: 0, lo: 0, hi: 0 };
        let sum = |n: i64| {
            (1..n).fold(int_expr(0), |sum, i| Expr {
                kind: ExprKind::Binary(BinOp::Add, Box::new(sum), Box::new(int_expr(i))),
                ty: Ty(1),
                span,
            })
        };
        let lets = (0..100_000).fold(Step::Yield(sum(10)), |then, i| Step::Let {
            local: LocalId(i),
            value: sum(3),
            then: Box::new(then),
        });
        let step = (0..1_000).fold(lets, |otherwise, i| Step::If {
            cond: sum(if i == 0 { 100_000 } else { 10 }),
            then: Box::new(Step::Stop),
            otherwise: Box::new(otherwise),
        });
        std::thread::Builder::new()
            .stack_size(64 * 1024)
            .spawn(move || drop_step(step))
            .expect("spawn 64 KiB thread")
            .join()
            .expect("drop a deep step without overflow");
    }

    #[test]
    fn step_visit_preserves_preorder_and_uses_no_call_stack() {
        let tree = Step::If {
            cond: int_expr(1),
            then: Box::new(Step::Bind {
                local: LocalId(0),
                action: ActionId(10),
                args: vec![int_expr(2)],
                then: Box::new(Step::Yield(int_expr(3))),
            }),
            otherwise: Box::new(Step::Any(vec![
                Step::Bind {
                    local: LocalId(1),
                    action: ActionId(20),
                    args: vec![int_expr(4)],
                    then: Box::new(Step::Stop),
                },
                Step::Yield(int_expr(5)),
            ])),
        };
        let mut exprs = Vec::new();
        let mut binds = Vec::new();
        tree.visit(
            &mut |e| {
                if let ExprKind::Int(n) = e.kind {
                    exprs.push(n);
                }
            },
            &mut |a| binds.push(a.index()),
        );
        assert_eq!(exprs, vec![1, 2, 3, 4, 5]);
        assert_eq!(binds, vec![10, 20]);

        let deep = (0..100_000i64).rev().fold(Step::Yield(int_expr(100_000)), |then, i| Step::If {
            cond: int_expr(i),
            then: Box::new(then),
            otherwise: Box::new(Step::Stop),
        });
        std::thread::Builder::new()
            .stack_size(64 * 1024)
            .spawn(move || {
                let mut last = -1i64;
                deep.visit(
                    &mut |e| {
                        if let ExprKind::Int(n) = e.kind {
                            assert_eq!(n, last + 1);
                            last = n;
                        }
                    },
                    &mut |_| {},
                );
                assert_eq!(last, 100_000);
                drop_step(deep);
            })
            .expect("spawn 64 KiB thread")
            .join()
            .expect("visit 100k step chain without overflow");
    }
}
