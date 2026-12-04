package wiremap.model
package validator

import wiremap.model.formatter.Formatter

final private[model] class Validator(model: Model, evidence: Evidence, repository: Repository) {

  import Wiremap.{EvidenceFile, ModelFile}

  private def inModel(line: Int, message: String): Problem    = Problem(ModelFile, Some(line), message)
  private def inEvidence(line: Int, message: String): Problem = Problem(EvidenceFile, Some(line), message)

  private val rules = Rules(model)
  import Rules.reachable
  import rules.{edges, groupNodes, groups, nodes, subgroups}

  private val nodeBlocks: Map[NodeId, List[NodeEvidence]]    = evidence.nodes.groupBy(_.id)
  private val groupBlocks: Map[GroupId, List[GroupEvidence]] = evidence.groups.groupBy(_.id)

  private val edgeAnchors: Map[(NodeId, EdgeKind, NodeId), List[Anchor]] =
    evidence.nodes.flatMap(b => b.edges.map(a => ((b.id, a.kind, a.target), a.anchor))).groupMap(_._1)(_._2)

  def problems: List[Problem] =
    namespaces ++ nodeProblems ++ edgeProblems ++ groupProblems ++ ruleProblems ++ evidenceProblems ++ anchorProblems

  private def duplicates[A, K](items: List[A])(key: A => K, line: A => Int, problem: (A, Int) => Problem): List[Problem] =
    items
      .foldLeft((Map.empty[K, Int], List.empty[Problem])) { case ((seen, found), item) =>
        seen.get(key(item)) match {
          case Some(first) => (seen, problem(item, first) :: found)
          case None        => (seen + (key(item) -> line(item)), found)
        }
      }
      ._2
      .reverse

  private def repeats[A](items: List[A], show: A => String, problem: String => Problem): List[Problem] =
    items.diff(items.distinct).distinct.map(item => problem(s"`${show(item)}` is listed twice"))

  private def undeclaredNode(id: NodeId, problem: String => Problem): List[Problem] =
    if (nodes.contains(id)) Nil else List(problem(s"undeclared node `${id.value}`"))

  private def undeclaredGroup(id: GroupId, problem: String => Problem): List[Problem] =
    if (groups.contains(id)) Nil else List(problem(s"undeclared group `${id.value}`"))

  private def namespaces: List[Problem] =
    duplicates(model.nodes)(_.id, _.line, (n, first) => inModel(n.line, s"node `${n.id.value}` is already declared on line $first")) ++
      duplicates(model.groups)(_.id, _.line, (g, first) => inModel(g.line, s"group `${g.id.value}` is already declared on line $first"))

  private def nodeProblems: List[Problem] =
    model.nodes.flatMap { n =>
      val outside = if (n.kind == NodeKind.Actor && n.presence == Presence.Outside) List(s"actor `${n.id.value}` cannot be outside") else Nil
      val tech    = n.tech.flatMap(t => techProblem(n.kind, t, s"${n.kind.keyword} `${n.id.value}` cannot be `on $t`"))
      (outside ++ n.name.flatMap(nameProblem(n.id, _)) ++ tech).map(inModel(n.line, _))
    }

  // The kinds whose nodes may say what they are built on: the language of a service or a job, the engine of a store or a channel.
  private def hasTech(kind: NodeKind): Boolean =
    kind == NodeKind.Service || kind == NodeKind.Job || kind == NodeKind.Store || kind == NodeKind.Channel

  // A tech is one lowercase word with no version, so that `postgres:16` and `postgres:17` are the same, on a kind that may have one;
  // `subject` says what can't have it.
  private def techProblem(kind: NodeKind, tech: String, subject: => String): Option[String] =
    if (!hasTech(kind)) Some(s"$subject; only services, jobs, stores and channels have `on`")
    else if (tech.headOption.exists(c => c >= 'a' && c <= 'z') && tech.forall(c => (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9'))) None
    else Some(s"`$tech` is not one lowercase word: a lowercase letter, then lowercase letters and digits, with no version")

  // A name is one UpperCamelCase token that spells the id: only its capitals and the id's separators differ.
  private def nameProblem(id: NodeId, name: String): Option[String] = {
    val points = name.codePoints().toArray
    if (!points.headOption.exists(Character.isUpperCase) || !points.forall(Character.isLetterOrDigit))
      Some(s"the name `$name` is not UpperCamelCase: an uppercase letter, then letters and digits")
    else {
      // Compared code point by code point, so that a capital that only folds to the id's letter, such as `K` (the Kelvin sign) for `k`,
      // doesn't spell it.
      val spelled = id.value.filterNot(c => c == '-' || c == '_' || c == '.').codePoints().toArray
      val same    = (n: Int, i: Int) => n == i || n == Character.toUpperCase(i) || n == Character.toLowerCase(i)
      if (points.length == spelled.length && points.zip(spelled).forall(same(_, _))) None
      else Some(s"the name `$name` does not spell `${id.value}`: with case ignored, it must equal the id without its `-`, `_` and `.`")
    }
  }

  private def fits(kind: EdgeKind, target: NodeKind): Boolean = kind match {
    case EdgeKind.Call                       => target == NodeKind.Service || target == NodeKind.External
    case EdgeKind.Read | EdgeKind.Write      => target == NodeKind.Store
    case EdgeKind.Publish | EdgeKind.Consume => target == NodeKind.Channel
  }

  private def edgeProblems: List[Problem] = {
    val perEdge = edges.flatMap { (source, edge) =>
      val at      = inModel(edge.line, _)
      val target  = nodes.get(edge.target)
      val kind    = target.toList.flatMap { t =>
        if (fits(edge.kind, t.kind)) Nil
        else List(at(s"a ${edge.kind.keyword} edge cannot target ${t.kind.keyword} `${t.id.value}`"))
      }
      val planned =
        if (edge.planned) Nil
        else if (source.presence == Presence.Planned) List(at(s"an edge from planned node `${source.id.value}` must be planned"))
        else if (target.exists(_.presence == Presence.Planned)) List(at(s"an edge to planned node `${edge.target.value}` must be planned"))
        else Nil
      val channel = if (source.kind == NodeKind.Channel) List(at(s"channel `${source.id.value}` cannot start edges")) else Nil
      val self    =
        if (edge.target != source.id) Nil
        else if (edge.kind != EdgeKind.Call)
          List(at(s"`${source.id.value}` has a ${edge.kind.keyword} edge to itself; only a call may target its own node"))
        // A call from any other kind but an external to itself already targets a kind that doesn't fit.
        else if (source.kind == NodeKind.External) List(at(s"external `${source.id.value}` calls itself; only a service may"))
        else Nil
      val via     = edge.via.filter(v => nodes.contains(NodeId(v))).map(v => at(s"via `$v` is a node")).toList
      undeclaredNode(edge.target, at) ++ kind ++ planned ++ channel ++ self ++ via
    }
    val perNode = model.nodes.flatMap { n =>
      val twice     = duplicates(n.edges)(
        e => (e.kind, e.target),
        _.line,
        (e, first) => inModel(e.line, s"`${n.id.value}` already has a ${e.kind.keyword} edge to `${e.target.value}` on line $first")
      )
      val readWrite = n.edges.filter(_.kind == EdgeKind.Write).flatMap { w =>
        n.edges.find(r => r.kind == EdgeKind.Read && r.target == w.target).map { r =>
          inModel(math.max(r.line, w.line), s"`${n.id.value}` both reads and writes `${w.target.value}`; a write also reads")
        }
      }
      twice ++ readWrite
    }
    perEdge ++ perNode
  }

  private def groupProblems: List[Problem] =
    model.groups.flatMap { g =>
      val members = g.members.flatMap(m => undeclaredNode(m.node, inModel(m.line, _))) ++
        duplicates(g.members)(_.node, _.line, (m, first) => inModel(m.line, s"member `${m.node.value}` is already listed on line $first"))
      val inner   = g.groups.flatMap(i => undeclaredGroup(i.group, inModel(i.line, _))) ++
        duplicates(g.groups)(_.group, _.line, (i, first) => inModel(i.line, s"group `${i.group.value}` is already listed on line $first"))
      val cyclic  = reachable(g.id, subgroups).contains(g.id)
      val cycle   = if (cyclic) List(inModel(g.line, s"group `${g.id.value}` is inside itself")) else Nil
      val empty   = if (groupNodes.get(g.id).exists(_.nonEmpty)) Nil else List(inModel(g.line, s"group `${g.id.value}` has no nodes"))
      val twice   = for {
        m <- g.members
        if !cyclic
        i <- g.groups
        if groupNodes.get(i.group).exists(_.contains(m.node))
      } yield inModel(m.line, s"`${m.node.value}` is a member of `${g.id.value}` and also a node of the group `${i.group.value}` inside it")
      members ++ inner ++ cycle ++ empty ++ twice
    }

  private def selectorRefs(selectors: List[NodeSelector], at: String => Problem): List[Problem] =
    selectors.flatMap {
      case NodeSelector.Id(id)             => undeclaredNode(id, at)
      case NodeSelector.InGroup(group)     => undeclaredGroup(group, at)
      case NodeSelector.OfKind(kind, tech) => tech.flatMap(t => techProblem(kind, t, s"`any ${kind.keyword} on $t` selects nothing")).map(at).toList
    } ++ repeats(selectors, Formatter.selector, at)

  private def ruleProblems: List[Problem] =
    model.rules.flatMap { rule =>
      val at                 = inModel(rule.line, _)
      val text               = Formatter.rule(rule)
      val kinds              = rule.kinds match {
        case RuleKinds.AnyEdge     => Nil
        case RuleKinds.Only(kinds) =>
          val set = kinds.toSet
          repeats(kinds, _.keyword, at) ++
            (if (set.contains(EdgeKind.Read) && set.contains(EdgeKind.Write))
               List(at("a rule cannot list both read and write; read also matches writes"))
             else Nil) ++
            (if (Set(EdgeKind.Call, EdgeKind.Read, EdgeKind.Publish, EdgeKind.Consume).subsetOf(set))
               List(at("a rule that matches every kind must be written `edge`"))
             else Nil)
      }
      val exceptionSelectors = rule.exceptions.flatMap {
        case RuleException.From(from, to) => from :: to.toList
        case RuleException.To(to)         => List(to)
      }
      val refs               = (rule.from.toList ++ rule.to.toList ++ exceptionSelectors).flatMap(selectorRefs(_, at))
      val exceptions         = duplicates(rule.exceptions)(
        {
          case RuleException.From(from, to) => (from.toSet, to.toList.flatten.toSet)
          case RuleException.To(to)         => (Set.empty[NodeSelector], to.toSet)
        },
        _ => rule.line,
        (e, _) => at(s"the clause `except ${Formatter.exception(e)}` repeats another one")
      )
      val violations         = rules.broken(rule).map { case Violation(_, source, edge) =>
        val anchors = edgeAnchors.getOrElse((source, edge.kind, edge.target), Nil)
        val details =
          if (anchors.nonEmpty) anchors.map(a => s"\n  ${Formatter.proof(a.proof)} ($EvidenceFile:${a.line})").mkString
          else if (edge.planned) "\n  planned, no anchors"
          else "\n  no anchors"
        inModel(edge.line, s"${Formatter.edge(source, edge)} breaks `$text` (line ${rule.line})$details")
      }
      kinds ++ refs ++ exceptions ++ violations
    }

  // The anchors of a node, a tech or an edge on model line `line`: none when it can't have any, else one or two, never the same one twice.
  private def counted(what: String, line: Int, anchors: List[Anchor], forbidden: Option[String]): List[Problem] =
    (forbidden match {
      case Some(reason) => anchors.map(a => inEvidence(a.line, s"$what cannot have anchors: $reason"))
      case None         =>
        if (anchors.isEmpty) List(inModel(line, s"$what has no anchor in $EvidenceFile"))
        else anchors.drop(2).map(a => inEvidence(a.line, s"$what has more than two anchors"))
    }) ++ twice(anchors)

  private def twice(anchors: List[Anchor]): List[Problem] =
    duplicates(anchors)(_.proof, _.line, (a, first) => inEvidence(a.line, s"the same anchor is already on line $first"))

  private def evidenceProblems: List[Problem] = {
    val blocks = evidence.nodes.flatMap { b =>
      // The block's header, then its tech anchors, which are checked only against a node of the block's kind.
      val header  = nodes.get(b.id) match {
        case None                        => List(inEvidence(b.line, s"undeclared node `${b.id.value}`"))
        case Some(n) if n.kind != b.kind => List(inEvidence(b.line, s"`${b.id.value}` is a ${n.kind.keyword} in the model, not a ${b.kind.keyword}"))
        case Some(n)                     =>
          b.tech.flatMap { a =>
            val at = inEvidence(a.anchor.line, _)
            n.tech match {
              case None                   => List(at(s"`${b.id.value}` has no `on` in the model"))
              case Some(t) if t != a.tech => List(at(s"`${b.id.value}` is on `$t` in the model, not `${a.tech}`"))
              case Some(_)                => Nil
            }
          }
      }
      val anchors = b.edges.flatMap { a =>
        val at = inEvidence(a.anchor.line, _)
        if (!nodes.contains(a.target)) undeclaredNode(a.target, at)
        else
          nodes.get(b.id).toList.flatMap { n =>
            if (n.edges.exists(e => e.kind == a.kind && e.target == a.target)) Nil
            else List(at(s"`${b.id.value}` has no ${a.kind.keyword} edge to `${a.target.value}`"))
          }
      }
      header ++ anchors
    } ++ duplicates(evidence.nodes)(_.id, _.line, (b, first) => inEvidence(b.line, s"`${b.id.value}` already has a block on line $first")) ++
      duplicates(evidence.groups)(_.id, _.line, (b, first) => inEvidence(b.line, s"group `${b.id.value}` already has a block on line $first"))

    val nodeCounts = model.nodes.distinctBy(_.id).flatMap { n =>
      val own       = nodeBlocks.getOrElse(n.id, Nil).flatMap(_.own)
      val forbidden =
        if (n.presence == Presence.Outside) Some("it is outside")
        else if (n.presence == Presence.Planned) Some("it is planned")
        else if (n.kind == NodeKind.Actor) Some("it is an actor")
        else None
      // Only the anchors that repeat the node's tech count. The others, and those of a node with no tech or with one its kind can't have,
      // are reported on their own.
      val tech      = n.tech.filter(_ => hasTech(n.kind)).toList.flatMap { t =>
        counted(s"`${n.id.value} on $t`", n.line, nodeBlocks.getOrElse(n.id, Nil).flatMap(_.tech).filter(_.tech == t).map(_.anchor), forbidden)
      }
      counted(s"`${n.id.value}`", n.line, own, forbidden) ++ tech ++
        n.edges.distinctBy(e => (e.kind, e.target)).flatMap { e =>
          val anchors = edgeAnchors.getOrElse((n.id, e.kind, e.target), Nil)
          counted(s"`${Formatter.edge(n.id, e)}`", e.line, anchors, Option.when(e.planned)("it is planned"))
        }
    }

    val groupCounts = evidence.groups.flatMap { b =>
      if (!groups.contains(b.id)) List(inEvidence(b.line, s"undeclared group `${b.id.value}`"))
      else
        b.members.flatMap { a =>
          val at = inEvidence(a.anchor.line, _)
          if (!nodes.contains(a.node)) undeclaredNode(a.node, at)
          else if (!groups.get(b.id).exists(_.members.exists(_.node == a.node)))
            List(at(s"`${a.node.value}` is not a member of group `${b.id.value}`"))
          else if (nodes.get(a.node).exists(_.presence == Presence.Planned)) List(at(s"planned member `${a.node.value}` cannot have a member anchor"))
          else Nil
        }
    } ++ model.groups.distinctBy(_.id).flatMap { g =>
      val blocks   = groupBlocks.getOrElse(g.id, Nil)
      val own      = blocks.flatMap(_.own)
      val byMember = blocks.flatMap(_.members).groupMap(_.node)(_.anchor)
      val missing  =
        if (own.nonEmpty) Nil
        else
          g.members.filterNot(m => nodes.get(m.node).exists(_.presence == Presence.Planned)) match {
            case Nil      => List(inModel(g.line, s"group `${g.id.value}` has no anchor in $EvidenceFile"))
            case eligible =>
              eligible.filterNot(m => byMember.contains(m.node)).map { m =>
                inModel(m.line, s"member `${m.node.value}` of group `${g.id.value}` has no member anchor, and the group has no anchor of its own")
              }
          }
      missing ++ twice(own) ++ byMember.values.toList.flatMap(twice)
    }
    blocks ++ nodeCounts ++ groupCounts
  }

  private def anchorProblems: List[Problem] = {
    val anchors = evidence.nodes.flatMap(b => b.own ++ b.tech.map(_.anchor) ++ b.edges.map(_.anchor)) ++ evidence.groups.flatMap(b =>
      b.own ++ b.members.map(_.anchor)
    )
    // An anchor that doesn't hold is followed by its text, as a rule violation is by the edge's anchors.
    anchors.flatMap {
      case Anchor(proof @ Proof.At(path, snippet), _, line) =>
        repository
          .contains(path, snippet)
          .filterOrElse(identity, s"the snippet does not appear in `$path`")
          .swap
          .toOption
          .map(problem => inEvidence(line, s"$problem\n  ${Formatter.proof(proof)}"))
      case Anchor(Proof.Known(_), _, _)                     => None
    }
  }
}
