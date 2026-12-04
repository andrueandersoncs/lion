package wiremap.model
package validator

/**
  * The edges a model's rules forbid, found from the model alone.
  */
final private[model] class Rules(model: Model) {

  val nodes: Map[NodeId, Node]    = model.nodes.distinctBy(_.id).map(n => n.id -> n).toMap
  val groups: Map[GroupId, Group] = model.groups.distinctBy(_.id).map(g => g.id -> g).toMap
  val edges: List[(Node, Edge)]   = model.nodes.flatMap(n => n.edges.map(e => (n, e)))

  // A group's nodes include those of every group inside it, at any depth.
  val groupNodes: Map[GroupId, Set[NodeId]] =
    groups.keys.map(id => id -> (Rules.reachable(id, subgroups) + id).flatMap(groups.get).flatMap(_.members.map(_.node)).filter(nodes.contains)).toMap

  def subgroups(id: GroupId): List[GroupId] = groups.get(id).toList.flatMap(_.groups.map(_.group))

  // Rule by rule, in the model's order, and each rule's edges in the model's order.
  def violations: List[Violation] = model.rules.flatMap(broken)

  def broken(rule: Rule): List[Violation] = edges.collect { case (source, edge) if breaks(rule, source, edge) => Violation(rule, source.id, edge) }

  private def selects(selector: NodeSelector, id: NodeId): Boolean = selector match {
    case NodeSelector.Id(x)              => x == id
    case NodeSelector.OfKind(kind, tech) => nodes.get(id).exists(n => n.kind == kind && tech.forall(n.tech.contains))
    case NodeSelector.InGroup(group)     => groupNodes.get(group).exists(_.contains(id))
  }

  private def selectsAny(selectors: List[NodeSelector], id: NodeId): Boolean = selectors.exists(selects(_, id))

  private def breaks(rule: Rule, source: Node, edge: Edge): Boolean = {
    val kind     = rule.kinds match {
      case RuleKinds.AnyEdge     => true
      case RuleKinds.Only(kinds) => kinds.exists(k => k == edge.kind || (k == EdgeKind.Read && edge.kind == EdgeKind.Write))
    }
    val excepted = rule.exceptions.exists {
      case RuleException.From(from, to) => selectsAny(from, source.id) && to.forall(selectsAny(_, edge.target))
      case RuleException.To(to)         => selectsAny(to, edge.target)
    }
    kind &&
      rule.from.forall(selectsAny(_, source.id)) &&
      rule.to.forall(selectsAny(_, edge.target)) &&
      !excepted
  }
}

private[model] object Rules {

  // In one or more steps, so that `start` is in the result only when it is on a cycle.
  def reachable[A](start: A, next: A => List[A]): Set[A] = {
    def go(pending: List[A], seen: Set[A]): Set[A] = pending match {
      case Nil          => seen
      case head :: tail =>
        val fresh = next(head).filterNot(seen.contains).distinct
        go(fresh ++ tail, seen ++ fresh)
    }
    val first                                      = next(start).distinct
    go(first, first.toSet)
  }
}
