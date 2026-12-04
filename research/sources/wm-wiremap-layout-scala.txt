package wiremap.cli.viewer

import scala.collection.mutable

import wiremap.model.{Edge, EdgeKind, GroupId, Model, Node, NodeId, NodeKind}

/**
  * Where a model is drawn in one mode: its nodes, the route of each edge, and a region behind each group, in a drawing `width` by
  * `height`.
  */
final case class Layout(mode: Mode, width: Double, height: Double, nodes: List[PlacedNode], edges: List[Route], regions: List[Region])

final case class PlacedNode(id: NodeId, kind: NodeKind, center: Point, shape: Shape) {

  def glyph: Box = shape.glyph.shift(center)

  def labels: List[Box] = shape.labels.map(_.shift(center))

  def box: Box = shape.box.shift(center)

  def loopBox: Option[Box] = shape.loopBox.map(_.shift(center))
}

/**
  * The route of an edge, drawn the way its messages travel: a consume from its channel to its consumer, any other edge from its source to
  * its target. `head` is the arrowhead's triangle, its tip first, at the end of the path. A consume of a channel its consumer also
  * publishes to runs on the line of that publish, or the publish on the consume's, and `line` names the edge whose line it is: the page
  * draws that line once, with a head at each end.
  */
final case class Route(
  source: NodeId,
  kind: EdgeKind,
  target: NodeId,
  path: List[Segment],
  head: List[Point],
  line: Option[(NodeId, EdgeKind, NodeId)] = None
) {

  def from: NodeId = if (kind == EdgeKind.Consume) target else source

  def to: NodeId = if (kind == EdgeKind.Consume) source else target
}

/**
  * The region of a group: a rectangle behind its nodes, with the group's name at its top left. `inside` is the group whose region holds
  * this one.
  */
final case class Region(group: GroupId, box: Box, name: Box, nodes: Set[NodeId], inside: Option[GroupId])

/**
  * A layered layout, computed without a browser and the same for the same model.
  *
  * Nodes are placed in layers along the way edges travel (columns on wide screens, rows on narrow ones), after reversing the few edges that
  * close a cycle. On narrow screens, each node or group goes in the row where its edges are shortest, and a group's name opens its first
  * row. An edge that spans several layers is drawn as one direct curve when that crosses nothing, and otherwise passes through a reserved
  * slot in each layer between its ends. Within a layer, nodes, slots and group names are ordered to reduce crossings, with the members of
  * each group kept together and groups in the same order in every layer, then placed by a solver that keeps them apart while pulling each
  * towards its neighbours.
  *
  * This guarantees the constraints of the page by construction: an edge through slots runs straight inside a layer, at the height of its
  * own node or slot, and curves only in the gaps between layers, where nothing else is drawn, and a direct curve is checked against every
  * label, glyph and group name, so no edge crosses one. An edge may cross the region of a group. A group's region spans its layers and an
  * interval that, in each of those layers, holds only its members, its name and slots. A group that overlaps another without one holding
  * the other has no region, since rectangles could not show both.
  *
  * Edges of one kind that travel the same way from a node share a line. Edges that `apart` puts in different sets never do, as edges of
  * different kinds don't: the page shows what changed on edges by their sets.
  */
object Layout {

  def compute(model: Model, mode: Mode, apart: (NodeId, EdgeKind, NodeId) => Int = (_, _, _) => 0): Layout =
    Builder(Graph(model), mode, apart).layout

  // How long the straight run is that a path ends with before its arrowhead, so that the line meets the middle of the head's base.
  private[viewer] val HeadRun: Double = 14.0

  // The arrowhead at the end of a path: 10.5 long and 10.2 wide, pointing the way the path ends.
  private[viewer] def arrowhead(path: List[Segment]): List[Point] = path.lastOption.fold(Nil) { last =>
    val tip  = last.end
    val from = last match {
      case Segment.Line(a, _)         => a
      case Segment.Curve(_, _, c2, _) => c2
    }
    val dx   = tip.x - from.x
    val dy   = tip.y - from.y
    val len  = math.hypot(dx, dy).max(1e-9)
    val ux   = dx / len
    val uy   = dy / len
    val bx   = tip.x - ux * 10.5
    val by   = tip.y - uy * 10.5
    List(tip, Point(bx - uy * 5.1, by + ux * 5.1), Point(bx + uy * 5.1, by - ux * 5.1))
  }
}

// An edge between nodes of the graph, by index.
final private[viewer] case class Link(source: Int, target: Int, edge: Edge) {

  def kind: EdgeKind = edge.kind

  def from: Int = if (kind == EdgeKind.Consume) target else source

  def to: Int = if (kind == EdgeKind.Consume) source else target
}

// A group drawn as a region, with the nodes it holds at any depth and the region that holds it.
final private[viewer] case class Area(id: GroupId, nodes: Set[Int], parent: Option[Int])

// The model as the layout sees it: nodes in a fixed order, edges between them, and the groups that can be drawn as regions. References
// to undeclared nodes and groups are left out, so that a model that doesn't validate still lays out.
final private[viewer] class Graph(model: Model) {

  val nodes: IndexedSeq[Node] = model.nodes.distinctBy(_.id).sortBy(n => (n.kind.ordinal, n.id.value)).toIndexedSeq

  private val index: Map[NodeId, Int] = nodes.map(_.id).zipWithIndex.toMap

  // The first edge for each pair of ends and kind, as the diff takes it. Of a node's edges to itself only a call is drawn, as a loop on its
  // node, which plays no part in placing nodes. Only a service may call itself, but the Change tab puts a removed call back on its node,
  // which may have become another kind.
  val edges: IndexedSeq[Link] = nodes.zipWithIndex
    .flatMap((n, s) => n.edges.flatMap(e => index.get(e.target).filter(t => t != s || e.kind == EdgeKind.Call).map(t => Link(s, t, e))))
    .distinctBy(l => (l.source, l.kind, l.target))
    .sortBy(l => (l.source, l.kind.ordinal, l.target))

  val (loops, links) = edges.partition(l => l.source == l.target)

  private val groups = model.groups.distinctBy(_.id).map(g => g.id -> g).toMap

  // The nodes of a group, at any depth.
  def nodesOf(id: GroupId): Set[NodeId] = held.getOrElse(id, Set.empty).map(nodes(_).id)

  // The nodes of each group, from every group it reaches, each visited once: groups may share inner groups, and in a model that doesn't
  // validate, hold each other.
  private val held: Map[GroupId, Set[Int]] = groups.keys.map { id =>
    @annotation.tailrec
    def reach(todo: List[GroupId], seen: Set[GroupId]): Set[GroupId] = todo match {
      case Nil                  => seen
      case g :: rest if seen(g) => reach(rest, seen)
      case g :: rest            => reach(groups.get(g).fold(Nil)(_.groups.map(_.group)) ++ rest, seen + g)
    }
    id -> reach(List(id), Set.empty).flatMap(g => groups.get(g).fold(Nil)(_.members.flatMap(m => index.get(m.node)))).toSet
  }.toMap

  // Larger groups first, so that a group overlapping a larger one is the one left without a region. A group with the same nodes as one
  // accepted before it is drawn inside it.
  val areas: IndexedSeq[Area] = held.toList
    .filter(_._2.nonEmpty)
    .sortBy((id, ns) => (-ns.size, id.value))
    .foldLeft(Vector.empty[Area]) { case (accepted, (id, ns)) =>
      if (accepted.forall(a => ns.subsetOf(a.nodes) || a.nodes.subsetOf(ns) || !ns.exists(a.nodes.contains))) {
        val parent = accepted.lastIndexWhere(a => ns.subsetOf(a.nodes))
        accepted :+ Area(id, ns, Option.when(parent >= 0)(parent))
      } else accepted
    }

  // The regions holding each node, outermost first.
  val chains: IndexedSeq[List[Int]] = nodes.indices.map(i => areas.indices.filter(a => areas(a).nodes.contains(i)).toList)

  // How many levels of regions a region holds, which sets how far it reaches into the gaps between layers.
  val heights: IndexedSeq[Int] = {
    val h = Array.fill(areas.size)(0)
    areas.indices.reverse.foreach(a => areas(a).parent.foreach(p => h(p) = h(p).max(h(a) + 1)))
    h.toIndexedSeq
  }

  def deepest(node: Int): Option[Int] = chains(node).lastOption

  // The deepest region holding all these nodes.
  def commonOf(nodes: Iterable[Int]): Option[Int] = nodes.map(chains(_)).reduceOption((x, y) => x.filter(y.contains)).flatMap(_.lastOption)
}

final private[viewer] class Builder(g: Graph, mode: Mode, apart: (NodeId, EdgeKind, NodeId) => Int) {

  private val wide = mode == Mode.Wide

  // The set of each link, by index: links in different sets never share a line.
  private val sets: IndexedSeq[Int] = g.links.map(l => apart(g.nodes(l.source).id, l.kind, g.nodes(l.target).id))

  private val looped: Set[Int] = g.loops.map(_.source).toSet

  // A node that publishes to a channel and consumes from it has one line between them for both edges, unless they are in different sets
  // or only one is planned, which the page draws differently: the publish and the consume of each pair, by index.
  private val pairs: IndexedSeq[(Int, Int)] = g.links.indices.flatMap { i =>
    val l = g.links(i)
    Option
      .when(l.kind == EdgeKind.Publish)(g.links.indexWhere(c => c.kind == EdgeKind.Consume && c.source == l.source && c.target == l.target))
      .filter(j => j >= 0 && sets(j) == sets(i) && g.links.lift(j).exists(_.edge.planned == l.edge.planned))
      .map(i -> _)
  }

  // A node is sized for the text the page shows: its name, or its id when it has none, and the tech under it, if it has one.
  private val shapes: IndexedSeq[Shape] =
    g.nodes.zipWithIndex.map((n, v) => Shapes.of(n.kind, n.name.getOrElse(n.id.value), mode, caption = n.tech, loop = looped(v)))

  // Space around elements across a layer: two neighbours are at least the sum of their margins apart.
  private val nodeMargin                  = if (wide) 18.0 else 8.0
  private val dummyMargin                 = if (wide) 10.0 else 6.0
  // How far apart the lines of edges sharing a lane run.
  private val bundleGap                   = if (wide) 10.0 else 8.0
  // How far apart the points of edges on a side of a node are: an arrowhead is 10.2 wide, and 11.7 with a read's outline.
  private val headGap                     = 13.0
  private val lineGap                     = 10.0
  // How close a line may come to a head, or to another line, on a crowded side.
  private val headLineGap                 = 7.0
  private val lineLineGap                 = 5.0
  private val nameMargin                  = if (wide) 8.0 else 4.0
  private val regionGap                   = if (wide) 28.0 else 12.0
  // Space inside a region, across layers and along them.
  private val orderPad                    = if (wide) 18.0 else 10.0
  private def layerPad(area: Int): Double = if (wide) 12.0 + 6 * g.heights(area) else 10.0 + 6 * g.heights(area)
  private val baseGap                     = if (wide) 32.0 else 30.0
  private val margin                      = if (wide) 24.0 else 20.0
  // The narrow layout is drawn 360 units wide, which a phone shows at about one unit per CSS pixel.
  private val phoneWidth                  = 360.0

  private val n = g.nodes.size

  // A link oriented from its node in the lower layer to its node in the upper layer, `reversed` when that is against the way it travels.
  final private case class Step(link: Int, lower: Int, upper: Int, reversed: Boolean)

  // Each link from where it travels from to where it travels to, unless that closes a cycle: the links pointing backwards in the order of
  // `rank`, a walk that starts from the actors, then from the other nodes nothing reaches, then from the rest, are the ones that return to
  // a node the walk came through, such as a reply to a caller or a service consuming the channel it publishes to, and those are reversed.
  private val forward: IndexedSeq[Step] = {
    val rank = walk(
      n,
      g.links.map(l => (l.from, l.to)),
      g.links.filter(l => g.nodes(l.target).kind == NodeKind.Channel).map(l => (l.from, l.to)),
      g.nodes(_).kind == NodeKind.Actor,
      identity,
      _ => true
    )
    g.links.zipWithIndex.map { (l, i) =>
      if (rank(l.from) < rank(l.to)) Step(i, l.from, l.to, reversed = false) else Step(i, l.to, l.from, reversed = true)
    }
  }

  private val below: IndexedSeq[List[Int]] = (0 until n).map(v => forward.filter(_.lower == v).map(_.upper).distinct.toList)
  private val above: IndexedSeq[List[Int]] = (0 until n).map(v => forward.filter(_.upper == v).map(_.lower).distinct.toList)

  // The rank of each of `size` items in the reverse postorder of a depth-first walk along `links`, started from the items holding an
  // `actor`, then from those no link reaches, then from the rest, each by `tie`, after keepChannels.
  private def walk(
    size: Int,
    links: Seq[(Int, Int)],
    pipes: Seq[(Int, Int)],
    actor: Int => Boolean,
    tie: Int => Int,
    movable: Int => Boolean
  ): IndexedSeq[Int] = {
    val succ                = links.groupMap(_._1)(_._2)
    val reached             = links.map(_._2).toSet
    val seen                = new Array[Boolean](size)
    var post                = List.empty[Int]
    def visit(v: Int): Unit = if (!seen(v)) {
      seen(v) = true
      succ.getOrElse(v, Nil).distinct.sorted.foreach(visit)
      post = v :: post
    }
    (0 until size).sortBy(v => (!actor(v), reached(v), tie(v))).foreach(visit)
    val rank                = new Array[Int](size)
    keepChannels(post.toVector, links, pipes, movable).zipWithIndex.foreach((v, i) => rank(v) = i)
    rank.toIndexedSeq
  }

  // Keeps each channel between its publishers and its consumers in an order of the items `links` join: while one of the `pipes` (a publish
  // or a consume, from where it travels from) points backwards, the item it reaches moves to just after the one it leaves, such as a
  // consumer to just after its channel, when that leaves fewer pipes backwards and no more links backwards in all. Only `movable` items
  // move.
  private def keepChannels(start: Vector[Int], links: Seq[(Int, Int)], pipes: Seq[(Int, Int)], movable: Int => Boolean): Vector[Int] = {
    def ranks(order: Vector[Int]): Map[Int, Int]                   = order.zipWithIndex.toMap
    def backwards(rank: Map[Int, Int], l: (Int, Int)): Boolean     = rank.getOrElse(l._1, 0) > rank.getOrElse(l._2, 0)
    def cost(order: Vector[Int]): (Int, Int)                       = {
      val rank = ranks(order)
      (pipes.count(backwards(rank, _)), links.count(backwards(rank, _)))
    }
    def moved(order: Vector[Int], v: Int, after: Int): Vector[Int] = {
      val rest = order.filterNot(_ == v)
      rest.patch(rest.indexOf(after) + 1, Vector(v), 0)
    }
    // A channel that one item both publishes to and consumes from can't be kept between them, and is left where it is.
    val looped                                                     = pipes.filter(p => pipes.contains(p.swap)).flatMap(p => List(p._1, p._2)).toSet
    val active                                                     = pipes.filterNot(p => looped(p._1) || looped(p._2))
    var order                                                      = start
    var current                                                    = cost(order)
    var changed                                                    = true
    while (changed) {
      changed = false
      active.foreach { (from, to) =>
        if (!changed && backwards(ranks(order), (from, to))) {
          Option
            .when(movable(to))(moved(order, to, from))
            .map(o => (cost(o), o))
            .filter((c, _) => c._1 < current._1 && c._2 <= current._2)
            .foreach { (c, o) =>
              order = o
              current = c
              changed = true
            }
        }
      }
    }
    order
  }

  // Wide: each node in the layer after its furthest predecessor, then each source that is not an actor moved up to just before its first
  // successor. A node without edges joins the first layer of the nodes in its group.
  private lazy val wideLayers: IndexedSeq[Int] = {
    val order = (0 until n).sortBy(v => topological(v))
    val layer = Array.fill(n)(0)
    order.foreach(v => layer(v) = above(v).map(layer(_) + 1).maxOption.getOrElse(0))
    order.reverse.foreach { v =>
      if (above(v).isEmpty && g.nodes(v).kind != NodeKind.Actor) below(v).map(layer).minOption.foreach(m => layer(v) = m - 1)
    }
    (0 until n).foreach { v =>
      if (above(v).isEmpty && below(v).isEmpty)
        g.deepest(v)
          .flatMap(a => g.areas(a).nodes.filter(u => above(u).nonEmpty || below(u).nonEmpty).map(layer).minOption)
          .foreach(m => layer(v) = m)
    }
    compact(layer.toIndexedSeq)
  }

  // Narrow: a sink sits beside a node of its own group that acts on it, in the same layer, with a straight edge between them, when the
  // pair fits a phone's width with room for two levels of groups around it. This keeps groups short. A channel holds none, since its
  // label is on its right, and any node holds at most one. A sink with a loop doesn't sit beside, since the edge would reach it through
  // its loop.
  private val host: IndexedSeq[Option[Int]] =
    if (wide) IndexedSeq.fill(n)(None)
    else {
      val taken                           = mutable.Set.empty[Int]
      // One edge between them, since the straight route beside the host has room for only one line.
      def single(u: Int, v: Int): Boolean = forward.count(s => s.lower == u && s.upper == v) == 1
      val width                           = (v: Int) => shapes(v).box.width
      (0 until n).map { v =>
        val candidates =
          if (below(v).nonEmpty || g.nodes(v).kind == NodeKind.Actor || looped(v)) Nil
          else
            above(v).filter { u =>
              !taken(u) && g.nodes(u).kind != NodeKind.Channel && g.deepest(u) == g.deepest(v) && single(u, v) &&
                width(u) + 2 * nodeMargin + width(v) <= phoneWidth - 2 * margin - 4 * orderPad
            }
        val chosen     = candidates.maxByOption(u => (topological(u), -u))
        chosen.foreach(taken += _)
        chosen
      }
    }

  // The sinks beside each node.
  private val guests: IndexedSeq[IndexedSeq[Int]] = (0 until n).map(v => (0 until n).filter(host(_).contains(v)))

  // How far right of its host a sink sits.
  private val satellite: IndexedSeq[Double] =
    (0 until n).map(v => host(v).fold(0.0)(u => shapes(u).box.right + 2 * nodeMargin - shapes(v).box.left))

  // Narrow: the layers of a group's content, relative to its first layer, and how many layers and how much width it takes.
  final private case class Stack(layers: Map[Int, Int], starts: Map[Int, Int], height: Int, width: Double)

  private enum Part {
    case One(node: Int)
    case Block(area: Int, inside: Stack)
  }

  // Narrow: each group is laid out on its own, with its name at the start of its first layer, and is then placed as one block among the
  // nodes and groups beside it. Blocks go in the order edges travel between them, each where its edges to the blocks already placed are
  // shortest: in a layer with room for it beside what is there, or in a new layer opened at that point, which lengthens the edges
  // across it. An edge needs room in each layer it passes, so those count towards a layer's width. A block that nothing before it
  // reaches may also go above some of its predecessors, so that its edges run upwards rather than far down.
  private def stack(scope: Option[Int], budget: Double, reserve: Double): Stack = {
    val units                                               = (0 until n).filter(v => g.deepest(v) == scope && host(v).isEmpty).map(Part.One(_)) ++
      g.areas.indices
        .filter(g.areas(_).parent == scope)
        .map(a => Part.Block(a, stack(Some(a), budget - 2 * orderPad - regionGap, Shapes.nameWidth(g.areas(a).id.value) + 2 * nameMargin)))
    def nodes(u: Part): Set[Int]                            = u match {
      case Part.One(v)      => Set(v) ++ guests(v)
      case Part.Block(a, _) => g.areas(a).nodes
    }
    def height(u: Part): Int                                = u match {
      case Part.One(_)           => 1
      case Part.Block(_, inside) => inside.height
    }
    def width(u: Part): Double                              = u match {
      case Part.One(v)           =>
        guests(v).map(w => satellite(w) + shapes(w).box.right).foldLeft(shapes(v).box.right)(_.max(_)) -
          shapes(v).box.left + 2 * nodeMargin
      case Part.Block(a, inside) => inside.width.max(Shapes.nameWidth(g.areas(a).id.value) + 2 * nameMargin) + 2 * orderPad + regionGap
    }
    val owner                                               = units.indices.flatMap(i => nodes(units(i)).map(_ -> i)).toMap
    val links                                               = g.links.flatMap(l => owner.get(l.from).zip(owner.get(l.to))).filter(_ != _).distinct
    val succ                                                = units.indices.map(i => links.filter(_._1 == i).map(_._2).distinct.sorted)
    val pred                                                = units.indices.map(i => links.filter(_._2 == i).map(_._1).distinct.sorted)
    val pipes                                               = g.links
      .filter(l => g.nodes(l.target).kind == NodeKind.Channel)
      .flatMap(l => owner.get(l.from).zip(owner.get(l.to)))
      .filter(_ != _)
      .distinct
    // Units are placed in the order of a walk from the units holding actors, then from those nothing reaches.
    val rank                                                = walk(
      units.size,
      links,
      pipes,
      i => nodes(units(i)).exists(g.nodes(_).kind == NodeKind.Actor),
      i => nodes(units(i)).minOption.getOrElse(0),
      i =>
        units.lift(i).exists {
          case Part.One(_)      => true
          case Part.Block(_, _) => false
        }
    )
    val start                                               = new Array[Int](units.size)
    val placed                                              = new Array[Boolean](units.size)
    def end(j: Int): Int                                    = start(j) + height(units(j))
    // The first layer holds the group's name, so a new layer never opens above it.
    val lowest                                              = if (reserve > 0) 1 else 0
    // How wide each layer is: its units, the name, and the room of each edge passing it.
    def usage: mutable.Map[Int, Double]                     = {
      val used = mutable.Map.empty[Int, Double].withDefaultValue(0.0)
      used(0) += reserve
      units.indices.foreach(j => if (placed(j)) (start(j) until end(j)).foreach(k => used(k) += width(units(j))))
      links.foreach { (a, b) =>
        if (placed(a) && placed(b)) {
          val (upper, lower) = if (start(a) <= start(b)) (a, b) else (b, a)
          (end(upper) until start(lower)).foreach(k => used(k) += 2 * dummyMargin)
        }
      }
      used
    }
    // How much longer than one layer the edges between placed units and a unit at `at` would be: an edge running upwards counts more.
    // An edge counts more the further it runs, so that one long edge costs more than several edges each one layer longer.
    def far(d: Int): Double                                 = if (d >= 0) d + 0.3 * d * d else 3.0 - d + 0.3 * d * d
    def stretch(i: Int, at: Int, where: Int => Int): Double = {
      val h = height(units(i))
      pred(i).filter(placed).map(p => at - (where(p) + height(units(p)))).map(far).sum +
        succ(i).filter(placed).map(q => where(q) - (at + h)).map(far).sum
    }
    // Units go level by level, each level after its furthest predecessor, so that what a unit reaches is placed close below it before
    // what lies further down takes the room.
    val level                                               = new Array[Int](units.size)
    units.indices.sortBy(rank).foreach(i => level(i) = pred(i).filter(rank(_) < rank(i)).map(level(_) + 1).maxOption.getOrElse(0))
    units.indices.sortBy(i => (level(i), rank(i))).foreach { i =>
      val w                        = width(units(i))
      val h                        = height(units(i))
      val used                     = usage
      val ends                     = pred(i).filter(p => placed(p) && rank(p) < rank(i)).map(end)
      val last                     = units.indices.filter(placed).map(end).maxOption.getOrElse(0).max(lowest)
      val floor                    =
        if (succ(i).isEmpty) ends.minOption.getOrElse(0) else ends.maxOption.getOrElse(0)
      val linked                   = (pred(i) ++ succ(i)).filter(placed)
      def fits(at: Int): Boolean   = (at until at + h).forall(k => used(k) < 1e-6 || used(k) + w <= budget)
      def free(at: Int): Boolean   = fits(at) && !linked.exists(j => start(j) < at + h && at < end(j))
      // A layer is open when no placed block spans across it.
      def open(at: Int): Boolean   = units.indices.forall(j => !placed(j) || start(j) >= at || end(j) <= at)
      // How much a new layer at `at` adds to the edges it lengthens: those with one end above it and the other moved down by it.
      def passing(at: Int): Double = links.map { (a, b) =>
        if (placed(a) && placed(b) && ((start(a) < at) != (start(b) < at))) {
          val moved = (j: Int) => if (start(j) >= at) start(j) + h else start(j)
          far(moved(b) - (moved(a) + height(units(a)))) - far(start(b) - end(a))
        } else 0.0
      }.sum
      val existing                 = (floor to last).filter(free).map(at => (stretch(i, at, start(_)) + (if (at + h > last) 0.5 * (at + h - last) else 0), 0, at))
      val inserted                 = (floor.max(lowest) until last).filter(open).map { at =>
        val shifted = (j: Int) => if (start(j) >= at) start(j) + h else start(j)
        (stretch(i, at, shifted) + passing(at) + 0.5 * h, 1, at)
      }
      (existing ++ inserted).minOption match {
        case Some((_, 1, at)) =>
          units.indices.foreach(j => if (placed(j) && start(j) >= at) start(j) += h)
          start(i) = at
        case Some((_, _, at)) => start(i) = at
        case None             => start(i) = last
      }
      placed(i) = true
    }
    // A source that is not an actor, such as a scheduler, then moves down to just before the first block it feeds, so that its edges
    // stay short: into a layer there if one has room, or else into a layer of its own, moving everything from that block on down.
    units.indices.sortBy(i => -rank(i)).foreach { i =>
      if (pred(i).isEmpty && !nodes(units(i)).exists(g.nodes(_).kind == NodeKind.Actor)) {
        val h = height(units(i))
        val w = width(units(i))
        succ(i).map(start).minOption.filter(_ - h > start(i)).foreach { limit =>
          placed(i) = false
          val used = usage
          (limit - h to (limit - h - 2).max(start(i)) by -1)
            .find(at => (at until at + h).forall(k => used(k) < 1e-6 || used(k) + w <= budget)) match {
            case Some(at) => start(i) = at
            case None     =>
              units.indices.foreach(j => if (j != i && start(j) >= limit) start(j) += h)
              start(i) = limit
          }
          placed(i) = true
        }
      }
    }
    val layers                                              = mutable.Map.empty[Int, Int]
    val starts                                              = mutable.Map.empty[Int, Int]
    units.indices.foreach { i =>
      units(i) match {
        case Part.One(v)           => nodes(units(i)).foreach(w => layers(w) = start(i))
        case Part.Block(a, inside) =>
          starts(a) = start(i)
          inside.layers.foreach((w, l) => layers(w) = start(i) + l)
          inside.starts.foreach((b, l) => starts(b) = start(i) + l)
      }
    }
    Stack(layers.toMap, starts.toMap, units.indices.map(end).maxOption.getOrElse(1).max(1), usage.values.maxOption.getOrElse(0.0))
  }

  private lazy val narrow: Stack = stack(None, phoneWidth - 2 * margin, 0)

  private val baseLayers: IndexedSeq[Int] = if (wide) wideLayers else (0 until n).map(narrow.layers.getOrElse(_, 0))

  // The first and last layer of each region: the first holds its name.
  private val spans: IndexedSeq[Reach] = g.areas.indices.map { a =>
    val first = if (wide) g.areas(a).nodes.map(baseLayers).minOption.getOrElse(0) else narrow.starts.getOrElse(a, 0)
    Reach(first, g.areas(a).nodes.map(baseLayers).maxOption.getOrElse(first))
  }

  // The links drawn straight from a host to the sink beside it.
  private val side: Set[Int] =
    g.links.indices.filter(i => host(g.links(i).source).contains(g.links(i).target) || host(g.links(i).target).contains(g.links(i).source)).toSet

  private val steps: IndexedSeq[Step] =
    forward.map(s => if (baseLayers(s.lower) <= baseLayers(s.upper)) s else Step(s.link, s.upper, s.lower, !s.reversed))

  // Of each pair, the edge that travels the way of its step is drawn, and the other, which travels against it, runs on its line: the
  // edge each of those runs on, by index. Both run between the same two nodes, the other way, so exactly one is reversed.
  private val twins: Map[Int, Int] = pairs.map((p, c) => if (steps(p).reversed) p -> c else c -> p).toMap

  // The links that leave no line of their own: those beside their host, and those on the line of their pair.
  private def lineless(link: Int): Boolean = side(link) || twins.contains(link)

  // The other edge of each pair the drawn one carries, by index.
  private val carried: Map[Int, Int] = twins.map(_.swap)

  // How a link meets node `v`, one of its ends, for sharing a point and a line there: whether it leaves `v`, its kind and its set. A
  // drawn edge of a pair meets the node it leaves as its other edge does, which ends there with its head: at a channel as a publish that
  // reaches it, at its node as a consume that reaches that.
  private def meets(link: Int, v: Int): (Boolean, Int, Int) = {
    val l = carried.get(link).filter(_ => g.links(link).from == v).flatMap(g.links.lift).getOrElse(g.links(link))
    (l.from == v, l.kind.ordinal, sets(link))
  }

  private lazy val topological: IndexedSeq[Int] = {
    val degree = Array.tabulate(n)(v => above(v).size)
    val ready  = mutable.SortedSet.from((0 until n).filter(degree(_) == 0))
    val rank   = new Array[Int](n)
    var next   = 0
    while (ready.nonEmpty)
      ready.headOption.foreach { v =>
        ready -= v
        rank(v) = next
        next += 1
        below(v).foreach { w =>
          degree(w) -= 1
          if (degree(w) == 0) ready += w
        }
      }
    rank.toIndexedSeq
  }

  private def compact(layers: IndexedSeq[Int]): IndexedSeq[Int] = {
    val used = layers.distinct.sorted.zipWithIndex.toMap
    layers.map(l => used.getOrElse(l, 0))
  }

  // ---------- arrangement: elements in layers, ordered ----------

  final private case class Span(lo: Double, hi: Double)

  // The first and last layer a region spans.
  final private case class Reach(first: Int, last: Int) {

    def holds(layer: Int): Boolean = first <= layer && layer <= last
  }

  private enum Item {
    case Vertex(node: Int)
    case Dummy(step: Int)
    case Name(area: Int)
  }

  // An element of a layer, with its extent along the layers and across them relative to its anchor, and the region it sits in.
  final private case class Element(item: Item, layer: Int, area: Option[Int], along: Span, across: Span, margin: Double)

  private enum Entry {
    case Leaf(element: Int)
    case Block(area: Int, entries: List[Entry])
  }

  final private case class Arrangement(
    elements: IndexedSeq[Element],
    vertex: IndexedSeq[Int],
    chains: IndexedSeq[IndexedSeq[Int]],
    names: IndexedSeq[Int],
    layers: IndexedSeq[List[Entry]],
    bundles: Map[(Int, Boolean), IndexedSeq[Step]]
  ) {

    val up: IndexedSeq[List[Int]] = {
      val a = Array.fill(elements.size)(List.empty[Int])
      chains.foreach(c => c.zip(c.drop(1)).foreach((x, y) => a(y) = x :: a(y)))
      a.toIndexedSeq.map(_.reverse)
    }

    val down: IndexedSeq[List[Int]] = {
      val a = Array.fill(elements.size)(List.empty[Int])
      chains.foreach(c => c.zip(c.drop(1)).foreach((x, y) => a(x) = y :: a(x)))
      a.toIndexedSeq.map(_.reverse)
    }

  }

  private def isName(item: Item): Boolean = item match {
    case Item.Name(_) => true
    case _            => false
  }

  private def isVertex(item: Item): Boolean = item match {
    case Item.Vertex(_) => true
    case _              => false
  }

  private def isDummy(item: Item): Boolean = item match {
    case Item.Dummy(_) => true
    case _             => false
  }

  // Puts an element before the leaf at this index of the flattened entries, inside the deepest block that holds the leaves on both sides.
  private def insert(entries: List[Entry], index: Int, e: Int): List[Entry] = entries match {
    case Nil           => List(Entry.Leaf(e))
    case entry :: rest =>
      val size = flatten(List(entry)).size
      if (index <= 0) Entry.Leaf(e) :: entries
      else
        entry match {
          case Entry.Block(a, c) if index < size => Entry.Block(a, insert(c, index, e)) :: rest
          case _                                 => entry :: insert(rest, index - size, e)
        }
  }

  private def flatten(entries: List[Entry]): List[Int] = entries.flatMap {
    case Entry.Leaf(e)     => List(e)
    case Entry.Block(_, c) => flatten(c)
  }

  private def extent(box: Box): (Span, Span) =
    if (wide) (Span(box.left, box.right), Span(box.top, box.bottom)) else (Span(box.top, box.bottom), Span(box.left, box.right))

  private def arrange(slotted: Set[Int]): Arrangement = {
    val elements                      = mutable.ArrayBuffer.empty[Element]
    // A host and the sink beside it are one element. A host is never a sink, since it has an edge to its sink.
    val vertex                        = new Array[Int](n)
    (0 until n).filter(host(_).isEmpty).foreach { v =>
      val box             = guests(v).foldLeft(shapes(v).box)((b, w) => b.union(shapes(w).box.shift(Point(satellite(w), 0))))
      val (along, across) = extent(box)
      elements += Element(Item.Vertex(v), baseLayers(v), g.deepest(v), along, across, nodeMargin)
      (v +: guests(v)).foreach(vertex(_) = elements.size - 1)
    }
    val names                         = g.areas.indices.map { a =>
      val w               = Shapes.nameWidth(g.areas(a).id.value)
      val h               = Shapes.NameHeight
      // Narrow: level with the tops of the glyphs beside it.
      val (along, across) = extent(if (wide) Box(-w / 2, -h / 2, w / 2, h / 2) else Box(-w / 2, -16, w / 2, -16 + h))
      elements += Element(Item.Name(a), spans(a).first, Some(a), along, across, nameMargin)
      elements.size - 1
    }
    // Slotted edges that share an end share a lane, one per node rather than one per edge, keyed by the end with more of them. Each edge
    // still runs on a line of its own in the lane: `attempt` sizes the slots once it knows the order of the lines.
    val slots                         = steps.filter(s => slotted(s.link) && !lineless(s.link))
    val byLower                       = slots.groupBy(_.lower).view.mapValues(_.size).toMap
    val byUpper                       = slots.groupBy(_.upper).view.mapValues(_.size).toMap
    def lane(s: Step): (Int, Boolean) =
      if (byUpper.getOrElse(s.upper, 0) > byLower.getOrElse(s.lower, 0)) (s.upper, true) else (s.lower, false)
    def through(s: Step): Range       = baseLayers(s.lower) + 1 until baseLayers(s.upper)
    val lanes                         = slots.groupBy(lane)
    val shared                        = mutable.Map.empty[((Int, Boolean), Int), Int]
    val chains                        = steps.map { s =>
      if (lineless(s.link)) IndexedSeq.empty
      else {
        val dummies =
          if (!slotted(s.link)) IndexedSeq.empty
          else
            through(s).map { l =>
              shared.getOrElseUpdate(
                (lane(s), l), {
                  val members = lanes.getOrElse(lane(s), Nil)
                  val passing = members.filter(through(_).contains(l)).flatMap(t => List(t.lower, t.upper))
                  elements += Element(Item.Dummy(s.link), l, g.commonOf(passing), Span(0, 0), Span(0, 0), dummyMargin)
                  elements.size - 1
                }
              )
            }
        (vertex(s.lower) +: dummies) :+ vertex(s.upper)
      }
    }
    val count                         = baseLayers.maxOption.fold(0)(_ + 1).max(spans.map(_.last + 1).maxOption.getOrElse(0))
    val initial                       = Arrangement(elements.toIndexedSeq, vertex.toIndexedSeq, chains, names, IndexedSeq.fill(count)(Nil), lanes)
    order(initial)
  }

  // Barycentre sweeps down and up the layers, keeping the order with the fewest crossings.
  private def order(arr: Arrangement): Arrangement = {
    val m       = arr.elements.size
    val byLayer = arr.elements.indices.groupBy(e => arr.elements(e).layer)
    val start   = depthFirst
    val pos     = new Array[Double](m)

    def present(l: Int): IndexedSeq[Int] = g.areas.indices.filter(spans(_).holds(l))

    def sortLayer(l: Int, key: Int => Double, areaKey: Int => Double): List[Entry] = {
      val inLayer                                   = byLayer.getOrElse(l, IndexedSeq.empty)
      val areas                                     = present(l)
      def entries(parent: Option[Int]): List[Entry] = {
        val leaves = inLayer.filter(e => arr.elements(e).area == parent && (wide || !isDummy(arr.elements(e).item))).map { e =>
          val k = arr.elements(e).item match {
            case Item.Name(_) => Double.NegativeInfinity
            case _            => key(e)
          }
          (k, e, Entry.Leaf(e))
        }
        val blocks = areas.filter(g.areas(_).parent == parent).map(a => (areaKey(a), m + a, Entry.Block(a, entries(Some(a)))))
        (leaves ++ blocks).sortBy((k, tie, _) => (k, tie)).map(_._3).toList
      }
      // Narrow: slots are left out of the groups' blocks, then each goes where its key falls among the rest, inside a group's block when
      // that is where it falls, so that an edge passes through a group rather than around it.
      val floating                                  = inLayer.filter(e => !wide && isDummy(arr.elements(e).item))
      floating.sortBy(e => (key(e), e)).foldLeft(entries(None)) { (tree, e) =>
        val leaves = flatten(tree)
        val at     = leaves.indexWhere(o => !isName(arr.elements(o).item) && key(o) > key(e))
        insert(tree, if (at < 0) leaves.size else at, e)
      }
    }

    def place(entries: List[Entry]): Unit = {
      val flat = flatten(entries)
      flat.zipWithIndex.foreach((e, i) => pos(e) = (i + 0.5) / flat.size)
    }

    def areaKeys: Int => Double = {
      val keys = g.areas.map(a => mean(a.nodes.toList.sorted.map(v => pos(arr.vertex(v)))).getOrElse(0.5))
      a => keys(a)
    }

    def initialKey(e: Int): Double = arr.elements(e).item match {
      case Item.Vertex(v) => start(v).toDouble
      case Item.Dummy(s)  => g.links.lift(s).fold(0.0)(l => start(l.from) + 0.5)
      case Item.Name(_)   => Double.NegativeInfinity
    }
    val initialAreas               = g.areas.map(a => mean(a.nodes.toList.sorted.map(start(_).toDouble)).getOrElse(0.0))

    var layers = arr.layers.indices.map(l => sortLayer(l, initialKey, initialAreas)).toArray
    var best   = layers.toIndexedSeq
    var fewest = crossings(arr, best)
    (0 until 24).foreach { sweep =>
      val downward = sweep % 2 == 0
      val keys     = areaKeys
      val range    = if (downward) 1 until layers.length else (layers.length - 2) to 0 by -1
      range.foreach { l =>
        val key: Int => Double = e => mean((if (downward) arr.up(e) else arr.down(e)).map(pos)).getOrElse(pos(e))
        layers(l) = sortLayer(l, key, keys)
        place(layers(l))
      }
      val c        = crossings(arr, layers.toIndexedSeq)
      if (c < fewest) {
        fewest = c
        best = layers.toIndexedSeq
      }
    }
    arr.copy(layers = best)
  }

  // Discovery order of a depth-first walk from the sources, which starts the sweeps with related nodes together.
  private lazy val depthFirst: IndexedSeq[Int] = {
    val seen                = new Array[Boolean](n)
    val rank                = new Array[Int](n)
    var next                = 0
    def visit(v: Int): Unit = if (!seen(v)) {
      seen(v) = true
      rank(v) = next
      next += 1
      below(v).sortBy(topological).foreach(visit)
    }
    (0 until n).sortBy(v => (above(v).nonEmpty, topological(v))).foreach(visit)
    rank.toIndexedSeq
  }

  private def crossings(arr: Arrangement, layers: IndexedSeq[List[Entry]]): Int = {
    val index = new Array[Int](arr.elements.size)
    layers.foreach(entries => flatten(entries).zipWithIndex.foreach((e, i) => index(e) = i))
    layers.indices.map { l =>
      val links = layers.lift(l).toList.flatMap(flatten).flatMap(a => arr.down(a).map(b => (index(a), index(b)))).toArray
      var c     = 0
      for {
        i <- links.indices
        j <- i + 1 until links.length
      }
        if ((links(i)._1 - links(j)._1).sign * (links(i)._2 - links(j)._2).sign < 0) c += 1
      c
    }.sum
  }

  private def mean(xs: List[Double]): Option[Double] = if (xs.isEmpty) None else Some(xs.sum / xs.size)

  // ---------- coordinates ----------

  // An edge across several layers is first drawn as one direct curve, as P4 drew them. Where that curve would cross a label, a glyph or a
  // group name, it gets a slot in each layer it passes instead, and the layout is placed again with those slots, until no direct curve
  // crosses anything. Edges between neighbouring layers never need slots.
  def layout: Layout = {
    var slotted = Set.empty[Int]
    var placed  = attempt(slotted)
    while (placed.conflicts.nonEmpty) {
      slotted ++= placed.conflicts
      placed = attempt(slotted)
    }
    normalize(placed.nodes, placed.routes, placed.regions)
  }

  final private case class Placed(nodes: List[PlacedNode], routes: List[Route], regions: List[Region], conflicts: Set[Int])

  // The elements placed in line across the layers, grouped: the slots of each lane, where edges sharing an end run side by side, and
  // a node whose only neighbour is in the layer before it and in its group, such as a store and the service that uses it, so that they sit
  // level, when it is the middle one of that neighbour's neighbours in its layer.
  private def lanes(arr: Arrangement): IndexedSeq[Int] = {
    val parent                      = Array.tabulate(arr.elements.size)(identity)
    def find(e: Int): Int           = if (parent(e) == e) e
    else {
      val r = find(parent(e))
      parent(e) = r
      r
    }
    def union(a: Int, b: Int): Unit = {
      val (ra, rb) = (find(a), find(b))
      if (ra != rb) parent(ra.max(rb)) = ra.min(rb)
    }
    arr.chains.foreach { c =>
      val slots = c.drop(1).dropRight(1)
      slots.zip(slots.drop(1)).foreach(union)
    }
    val index                       = new Array[Int](arr.elements.size)
    arr.layers.foreach(entries => flatten(entries).zipWithIndex.foreach((e, i) => index(e) = i))
    arr.elements.indices.filter(e => isVertex(arr.elements(e).item)).foreach { u =>
      // Only a median of its neighbouring nodes in the next layer, so that a node with many keeps to their middle.
      val next    =
        arr.down(u).filter(o => isVertex(arr.elements(o).item) && arr.elements(o).layer == arr.elements(u).layer + 1).distinct.sortBy(index(_))
      val medians = (if (next.size % 2 == 0) List(next.size / 2 - 1, next.size / 2) else List(next.size / 2)).flatMap(next.lift)
      val single  = medians.filter(v =>
        isVertex(arr.elements(v).item) && arr.up(v).distinct == List(u) && arr.down(v).isEmpty && arr.elements(v).area == arr.elements(u).area
      )
      single.headOption.filter(v => find(v) == v).foreach(union(u, _))
    }
    arr.elements.indices.map(find)
  }

  // The solver's result: where each element and each region's sides are placed across the layers, and how wide the drawing is.
  final private case class Coordinates(at: IndexedSeq[Double], lo: IndexedSeq[Double], hi: IndexedSeq[Double], span: Double)

  // Places the elements across the layers. The slots of each lane in `aligned` share a single variable, so that a long edge runs straight
  // through every layer it passes and the nodes beside it move aside instead: this gives slots priority over nodes, as Brandes and Köpf's
  // alignment of long edges does. A lane whose shared variable would make the constraints circular keeps one variable per slot.
  private def coordinates(arr: Arrangement, lane: IndexedSeq[Int], wanted: Map[Int, IndexedSeq[Int]]): Coordinates = {
    val m                  = arr.elements.size
    val areas              = g.areas.size
    def lo(a: Int): Int    = m + 2 * a
    def hi(a: Int): Int    = m + 2 * a + 1
    // Narrow: two fixed variables, the left and right of the phone's frame, that every layer stays between when it can.
    val left               = m + 2 * areas
    val right              = left + 1
    val frame              = (phoneWidth - 2 * margin) / 2
    var aligned            = wanted.keySet
    var shared             = Map.empty[Int, Int]
    var vars               = right + 1
    def varOf(e: Int): Int = shared.getOrElse(lane(e), e)

    val constraints                                           = mutable.ArrayBuffer.empty[Separation.Constraint]
    // A group's name sits at the start of its region, where it is drawn, rather than where it would like to be: a name free to stay put
    // would hold its region open as its members move away.
    def nameOf(i: Int): Option[Int]                           = arr.elements(i).item match {
      case Item.Name(a) => Some(a)
      case _            => None
    }
    def size(i: Int): Double                                  = arr.elements(i).across.hi - arr.elements(i).across.lo
    def low(e: Entry): (Int, Double)                          = e match {
      case Entry.Leaf(i)     => nameOf(i).fold((varOf(i), arr.elements(i).across.lo))(a => (lo(a), orderPad))
      case Entry.Block(a, _) => (lo(a), 0.0)
    }
    def high(e: Entry): (Int, Double)                         = e match {
      case Entry.Leaf(i)     => nameOf(i).fold((varOf(i), arr.elements(i).across.hi))(a => (lo(a), orderPad + size(i)))
      case Entry.Block(a, _) => (hi(a), 0.0)
    }
    def marginOf(e: Entry): Double                            = e match {
      case Entry.Leaf(i)     => arr.elements(i).margin
      case Entry.Block(_, _) => regionGap / 2
    }
    def emit(entries: List[Entry], parent: Option[Int]): Unit = {
      entries.zip(entries.drop(1)).foreach { (a, b) =>
        val (av, ae) = high(a)
        val (bv, be) = low(b)
        constraints += Separation.Constraint(av, bv, ae - be + marginOf(a) + marginOf(b))
      }
      parent.foreach { p =>
        entries
          .filterNot {
            case Entry.Leaf(i) => nameOf(i).isDefined
            case _             => false
          }
          .foreach { e =>
            val (lv, le) = low(e)
            val (hv, he) = high(e)
            constraints += Separation.Constraint(lo(p), lv, orderPad - le)
            constraints += Separation.Constraint(hv, hi(p), he + orderPad)
          }
      }
      entries.foreach {
        case Entry.Block(a, c) => emit(c, Some(a))
        case Entry.Leaf(_)     => ()
      }
    }
    def build(): Unit                                         = {
      constraints.clear()
      shared = aligned.toList.sorted.zipWithIndex.map((r, k) => r -> (right + 1 + k)).toMap
      vars = right + 1 + shared.size
      arr.layers.foreach(emit(_, None))
      if (!wide) arr.layers.foreach { entries =>
        entries.headOption.foreach(e => constraints += Separation.Constraint(left, low(e)._1, -low(e)._2))
        entries.lastOption.foreach(e => constraints += Separation.Constraint(high(e)._1, right, high(e)._2))
      }
      (0 until areas).foreach(a => constraints += Separation.Constraint(lo(a), hi(a), 2 * orderPad + arr.names.lift(a).fold(0.0)(size)))
    }
    build()
    var circular                                              = Separation.circular(vars, constraints.toSeq)
    // On a cycle, nodes in line give way first, and slots only when that is not enough.
    def holdsNode(r: Int): Boolean                            = wanted.get(r).exists(_.exists(e => isVertex(arr.elements(e).item)))
    while (circular.nonEmpty && aligned.exists(r => shared.get(r).exists(circular))) {
      val caught = aligned.filter(r => shared.get(r).exists(circular))
      aligned = aligned -- (if (caught.exists(holdsNode)) caught.filter(holdsNode) else caught)
      build()
      circular = Separation.circular(vars, constraints.toSeq)
    }
    val laneOf                                                = shared.map((r, v) => v -> wanted.getOrElse(r, IndexedSeq(r)))

    // Start from each layer packed around zero, then pull each element towards its neighbours a few times.
    val initial                                                                 = new Array[Double](vars)
    initial(left) = -frame
    initial(right) = frame
    arr.layers.foreach { entries =>
      val flat  = flatten(entries)
      val sizes = flat.map(e => arr.elements(e).across.hi - arr.elements(e).across.lo + 2 * arr.elements(e).margin)
      var at    = -sizes.sum / 2
      flat.zip(sizes).foreach { (e, s) =>
        initial(e) = at + s / 2
        at += s
      }
    }
    laneOf.foreach((v, es) => initial(v) = es.map(initial(_)).sum / es.size)
    val weight                                                                  = (0 until vars).map { v =>
      if (v > right) laneOf.get(v).fold(1.0)(_.size.toDouble)
      else if (v >= left) if (wide) 0.001 else 1e6
      else if (v >= m) 0.001
      else
        arr.elements(v).item match {
          case Item.Name(_) => 0.05
          case _            => 1.0
        }
    }
    def variables(desired: IndexedSeq[Double]): IndexedSeq[Separation.Variable] =
      desired.zip(weight).map((d, w) => Separation.Variable(d, w))
    def withAreas(desired: Array[Double]): IndexedSeq[Double]                   = {
      (0 until areas).foreach { a =>
        val c = mean(g.areas(a).nodes.toList.sorted.map(v => desired(arr.vertex(v)))).getOrElse(0.0)
        desired(lo(a)) = c
        desired(hi(a)) = c
      }
      desired.toIndexedSeq
    }
    var x                                                                       = Separation.solve(variables(withAreas(initial)), constraints.toSeq)
    (0 until 30).foreach { _ =>
      val at      = (e: Int) => x(varOf(e))
      val desired = Array.tabulate(vars) { v =>
        laneOf.get(v) match {
          case Some(es) => mean(es.toList.flatMap(e => arr.up(e) ++ arr.down(e)).filterNot(es.contains).map(at)).getOrElse(x(v))
          case None     =>
            if (v >= m) x(v)
            else
              arr.elements(v).item match {
                case Item.Name(_) => x(v)
                case _            => mean((arr.up(v) ++ arr.down(v)).map(at)).getOrElse(x(v))
              }
        }
      }
      x = Separation.solve(variables(withAreas(desired)), constraints.toSeq)
    }
    val placed                                                                  = (0 until m).map { e =>
      nameOf(e).fold(x(varOf(e)))(a => x(lo(a)) + orderPad - arr.elements(e).across.lo)
    }
    Coordinates(placed, (0 until areas).map(a => x(lo(a))), (0 until areas).map(a => x(hi(a))), x(right) - x(left))
  }

  // Where each lane of slots should run: at the mean of its slots as first placed, or level with one of its edges' ends, whichever makes
  // its edges cross the fewest others, judged on straight lines between layers through the first placement.
  private def place(arr: Arrangement, lane: IndexedSeq[Int], lanes: Map[Int, IndexedSeq[Int]], placed: Coordinates): Map[Int, Double] = {
    val chosen                                                                       = mutable.Map.empty[Int, Double]
    def pos(e: Int): Double                                                          = chosen.getOrElse(lane(e), placed.at(e))
    val users                                                                        = lanes.map((r, es) => r -> arr.chains.indices.filter(i => arr.chains(i).exists(es.contains)))
    def line(i: Int, r: Int, t: Double): IndexedSeq[(Double, Double)]                =
      arr.chains(i).map(e => (arr.elements(e).layer.toDouble, if (lane(e) == r) t else pos(e)))
    def cross(a: IndexedSeq[(Double, Double)], b: IndexedSeq[(Double, Double)]): Int = {
      def hit(p: (Double, Double), q: (Double, Double), u: (Double, Double), v: (Double, Double)): Boolean = {
        val d = (q._1 - p._1) * (v._2 - u._2) - (q._2 - p._2) * (v._1 - u._1)
        if (d.abs < 1e-9) false
        else {
          val s = ((u._1 - p._1) * (v._2 - u._2) - (u._2 - p._2) * (v._1 - u._1)) / d
          val w = ((u._1 - p._1) * (q._2 - p._2) - (u._2 - p._2) * (q._1 - p._1)) / d
          s > 1e-9 && s < 1 - 1e-9 && w > 1e-9 && w < 1 - 1e-9
        }
      }
      a.indices.drop(1).count(j => b.indices.drop(1).exists(k => hit(a(j - 1), a(j), b(k - 1), b(k))))
    }
    lanes.toList.sortBy(_._1).foreach { (r, es) =>
      val mine                  = users.getOrElse(r, IndexedSeq.empty)
      val mean                  = es.map(placed.at).sum / es.size
      val ends                  = mine.flatMap(i => arr.chains(i).headOption.toList ++ arr.chains(i).lastOption.toList).distinct.map(placed.at)
      val others                = arr.chains.indices.filterNot(mine.contains)
      def score(t: Double): Int = mine.map { i =>
        val own = line(i, r, t)
        others.count { o =>
          val c = arr.chains(o)
          c.size > 1 && !c.exists(e => arr.chains(i).headOption.contains(e) || arr.chains(i).lastOption.contains(e)) && cross(own, line(o, r, 0)) > 0
        }
      }.sum
      val candidates            = (mean +: ends).distinct
      chosen(r) = candidates.minBy(t => (score(t), (t - mean).abs))
    }
    chosen.toMap
  }

  // Moves the slots of each lane, in every layer, to where the lane's target position falls among the other elements of the layer as
  // placed: inside a group's block when the target is within the group's sides, after its name, and otherwise between the elements on
  // either side of it. The lanes then keep the same order among themselves and the same side of each group in every layer, so that each
  // can be placed straight.
  private def realign(arr: Arrangement, lane: IndexedSeq[Int], targets: Map[Int, Double], placed: Coordinates): Arrangement = {
    def pos(e: Int): Double                                       = targets.getOrElse(lane(e), placed.at(e))
    def remove(entries: List[Entry]): List[Entry]                 = entries.flatMap {
      case Entry.Leaf(e) if targets.contains(lane(e)) => Nil
      case Entry.Block(a, c)                          => List(Entry.Block(a, remove(c)))
      case leaf                                       => List(leaf)
    }
    def put(entries: List[Entry], t: Double, e: Int): List[Entry] =
      entries.indexWhere {
        case Entry.Block(a, _) => placed.lo(a) < t && t < placed.hi(a)
        case Entry.Leaf(_)     => false
      } match {
        case -1 =>
          val k = entries.indexWhere {
            case Entry.Leaf(o)     => !isName(arr.elements(o).item) && pos(o) > t
            case Entry.Block(a, _) => placed.lo(a) >= t
          }
          entries.patch(if (k < 0) entries.size else k, List(Entry.Leaf(e)), 0)
        case k  =>
          entries.lift(k) match {
            case Some(Entry.Block(a, c)) => entries.updated(k, Entry.Block(a, put(c, t, e)))
            case _                       => entries
          }
      }
    val slots                                                     = arr.elements.indices.filter(e => targets.contains(lane(e))).sortBy(e => (targets.getOrElse(lane(e), 0.0), lane(e)))
    val layers                                                    = arr.layers.indices.map { l =>
      slots.filter(arr.elements(_).layer == l).foldLeft(remove(arr.layers(l)))((entries, e) => put(entries, targets.getOrElse(lane(e), 0.0), e))
    }
    arr.copy(layers = layers)
  }

  private def attempt(slotted: Set[Int]): Placed = {
    val first    = arrange(slotted)
    val lane     = lanes(first)
    val multi    = first.elements.indices.groupBy(lane).filter(_._2.size > 1)
    val loose    = coordinates(first, lane, Map.empty)
    // Narrow: a drawing too wide for the phone even with every lane loose keeps them loose, as straight lanes would only widen it more.
    val frame    = phoneWidth - 2 * margin + 1
    val overflow = !wide && loose.span > frame
    val slots    = multi.filter(_._2.forall(e => isDummy(first.elements(e).item)))
    // Wide: each lane where its edges cross the fewest others. Narrow: at the mean of its slots, which keeps phone lanes close to their ends.
    val targets  =
      if (wide) place(first, lane, slots, loose) else slots.map((r, es) => r -> es.map(loose.at).sum / es.size)
    // The lines of a lane side by side, ordered by where the ends they don't share were first placed, and each slot as wide as the lines
    // that pass it, so that no line moves across as others leave the lane.
    val lineOff  = first.bundles.flatMap { case ((_, upper), steps) =>
      val members = steps.map(t => (t.link, if (upper) t.lower else t.upper))
      // Edges of the lane that travel the same way from the node they share, with the same kind, are one line, such as a hub's calls or
      // every publish into a channel, with the line of a publish and a consume that ends there with a publish's head; others, such as a
      // call back to the hub, a write beside its calls or an edge of another set, run on lines of their own.
      val lines   = members.groupBy((m, far) => meets(m, g.links(m).source + g.links(m).target - far)).toList.map { (key, ms) =>
        (ms.map((_, far) => loose.at(first.vertex(far))).sum / ms.size, key, ms.map(_._1))
      }
      val order   = lines.sortBy((at, key, _) => (at, key))
      order.zipWithIndex.flatMap { case ((_, _, ms), k) => ms.map(_ -> (k - (order.size - 1) / 2.0) * bundleGap) }
    }
    val lines    = first.chains.indices.flatMap(l => first.chains(l).drop(1).dropRight(1).map(_ -> l)).groupMap(_._1)(_._2)
    val sized    = first.copy(elements = first.elements.indices.map { e =>
      lines.get(e).map(_.map(l => lineOff.getOrElse(l, 0.0))).fold(first.elements(e)) { offs =>
        first.elements(e).copy(across = Span(offs.min, offs.max))
      }
    })
    val arr      = if (overflow) sized else realign(sized, lane, targets, loose)
    var solution = coordinates(arr, lane, if (overflow) Map.empty else multi)
    // Narrow: when straight lanes push the drawing past the phone's frame, the lanes that bent most when loose bend again: as few as keep
    // the drawing in the frame, found by halving.
    if (!wide && !overflow && solution.span > frame) {
      val order                        = multi.toList
        .sortBy((r, es) => (!es.exists(e => isVertex(arr.elements(e).item)), -(es.map(loose.at).max - es.map(loose.at).min), r))
        .map(_._1)
      def release(k: Int): Coordinates = coordinates(arr, lane, multi -- order.take(k))
      var low                          = 0
      var high                         = order.size
      var best                         = release(high)
      while (low + 1 < high) {
        val mid = (low + high) / 2
        val c   = release(mid)
        if (c.span <= frame) {
          high = mid
          best = c
        } else low = mid
      }
      solution = best
    }
    val m        = arr.elements.size
    // A name sits at the start of its region, which nothing else occupies in its layer.
    val across   = Array.tabulate(m)(e =>
      arr.elements(e).item match {
        case Item.Name(a) => solution.lo(a) + orderPad - arr.elements(e).across.lo
        case _            => solution.at(e)
      }
    )

    // Along the layers: each layer is as deep as its deepest element, and the gap after it grows with how far its edges travel across.
    val count                                       = arr.layers.size
    // Each edge runs straight for a few units after leaving its node and before reaching it, so that a curve that travels far across
    // still clears the labels next to its ends.
    val stub                                        = Layout.HeadRun
    // A region's padding along the layers lies inside the bands of its first and last layers, so that the gaps hold nothing but curves.
    val inBefore                                    = (0 until count).map(l => arr.elements.filter(_.layer == l).map(-_.along.lo).maxOption.getOrElse(0.0).max(0))
    val inAfter                                     = (0 until count).map(l => arr.elements.filter(_.layer == l).map(_.along.hi).maxOption.getOrElse(0.0).max(0))
    val before                                      = (0 until count).map(l => inBefore(l) + stub + g.areas.indices.filter(spans(_).first == l).map(layerPad).maxOption.getOrElse(0.0))
    val after                                       = (0 until count).map(l => inAfter(l) + stub + g.areas.indices.filter(spans(_).last == l).map(layerPad).maxOption.getOrElse(0.0))
    // Narrow: a layer holding only group names sits close to the members below it.
    val namesOnly                                   = (0 until count).map(l =>
      arr.elements.exists(e => e.layer == l && isName(e.item)) && arr.elements.forall(e => e.layer != l || !isVertex(e.item))
    )
    val gaps                                        = (0 until count - 1).map { l =>
      val travel = flatten(arr.layers(l)).flatMap(a => arr.down(a).map(b => (across(a) - across(b)).abs)).maxOption.getOrElse(0.0)
      val curve  = if (wide) (travel * 0.08).min(24) else (travel * 0.15).min(50)
      // A gap that many edges cross gets room to keep them apart.
      val busy   = flatten(arr.layers(l)).map(arr.down(_).size).sum
      val room   = if (wide) ((busy - 4).max(0) * 2.5).min(40) else 0.0
      (if (namesOnly(l)) 10.0 else baseGap) + curve + room
    }
    val center                                      = (0 until count)
      .scanLeft(0.0)((c, l) => c + after(l) + gaps.lift(l).getOrElse(0.0) + before.lift(l + 1).getOrElse(0.0))
      .map(_ + before.headOption.getOrElse(0.0))
    def bandStart(l: Int): Double                   = center(l) - before(l)
    def bandEnd(l: Int): Double                     = center(l) + after(l)
    def point(along: Double, across: Double): Point = if (wide) Point(along, across) else Point(across, along)

    val nodes = (0 until n).map { v =>
      val e = arr.vertex(v)
      PlacedNode(g.nodes(v).id, g.nodes(v).kind, point(center(arr.elements(e).layer), across(e) + satellite(v)), shapes(v))
    }

    val regions = g.areas.indices.map { a =>
      val first  = spans(a).first
      val last   = spans(a).last
      val pad    = layerPad(a)
      val box    =
        if (wide) Box(center(first) - inBefore(first) - pad, solution.lo(a), center(last) + inAfter(last) + pad, solution.hi(a))
        else Box(solution.lo(a), center(first) - inBefore(first) - pad, solution.hi(a), center(last) + inAfter(last) + pad)
      val w      = Shapes.nameWidth(g.areas(a).id.value)
      val h      = Shapes.NameHeight
      val nameAt = arr.names(a)
      val name   =
        if (wide) Box(center(first) - inBefore(first), across(nameAt) - h / 2, center(first) - inBefore(first) + w, across(nameAt) + h / 2)
        else Box(across(nameAt) - w / 2, center(first) - 16, across(nameAt) + w / 2, center(first) - 16 + h)
      Region(g.areas(a).id, box, name, g.areas(a).nodes.map(g.nodes(_).id), g.areas(a).parent.map(g.areas(_).id))
    }

    def along(p: Point): Double                                               = if (wide) p.x else p.y
    def acrossOf(p: Point): Double                                            = if (wide) p.y else p.x
    def acrossFor(link: Int, e: Int): Double                                  =
      across(e) + (if (isDummy(arr.elements(e).item)) lineOff.getOrElse(link, 0.0) else 0.0)
    // Each group of edges has a point of its own on the side of a node where they leave or arrive, spread along that side in the order of
    // where they go next, so that edges that part, such as two calls between the same nodes in opposite directions, start and end apart.
    // Two points are an arrowhead's width, with the outline of a read's, and a little more apart when either has one, and otherwise as far
    // as parallel lines. On a side too short for that, a line comes closer to its neighbours first, down to clearing a head beside it, and
    // then every point comes closer alike. The edges in `straight` are drawn straight to their other end rather than through their slots.
    def offsets(straight: Set[Int]): (IndexedSeq[Double], IndexedSeq[Double]) = {
      val starts   = new Array[Double](g.links.size)
      val ends     = new Array[Double](g.links.size)
      // Where an edge is from each end once it has crossed the gap next to that end: at its slot in the next layer, or on its way to its
      // other end, where that node is drawn, beside its host if it is a sink beside one. A curve to a node layers away has turned only a
      // little by then.
      val attached = steps.filterNot(s => lineless(s.link)).flatMap { s =>
        val chain                                               = if (straight(s.link)) chain2(s) else arr.chains(s.link)
        val (a, b)                                              = (arr.elements(arr.vertex(s.lower)).layer, arr.elements(arr.vertex(s.upper)).layer)
        def next(e: Int, v: Int, far: Int, gap: Double): Double =
          if (e != arr.vertex(far)) acrossFor(s.link, e)
          else {
            val (from, to) = (acrossOf(nodes(v).center), acrossOf(nodes(far).center))
            from + (to - from) * turned(gap / (center(b) - center(a)).max(1e-9))
          }
        List(
          ((s.lower, true), (chain.lift(1).fold(0.0)(next(_, s.lower, s.upper, bandStart(a + 1) - center(a))), s.link)),
          ((s.upper, false), (chain.lift(chain.size - 2).fold(0.0)(next(_, s.upper, s.lower, center(b) - bandEnd(b - 1))), s.link))
        )
      }
      // Edges of one kind and set travelling the same way from the node share their point, as they share a line. Those that travel to
      // the node end there with their arrowhead, as does a pair's line where its other edge ends.
      attached.groupBy(_._1).foreach { case ((v, leaving), es) =>
        // With more than one point on the side, a point's edges part where another point's edges come between them, in the order of where
        // they go, so that the points are in that order and no two edges cross beside the node; or, on a side without room for that many
        // points, into those that go before the node and those that go after it; or not at all on a side without room for those.
        type Spot = (Double, ((Boolean, Int, Int), Int), List[Int])
        val shared                                                    = es.map(_._2).groupBy((_, l) => meets(l, v))
        val middle                                                    = acrossOf(nodes(v).center)
        val room                                                      = 2 * Shapes.reach(g.nodes(v).kind, shapes(v), mode, leaving)
        def way(at: Double): Int                                      = if (at < middle - 0.5) -1 else if (at > middle + 0.5) 1 else 0
        def mean(ms: Seq[(Double, Int)]): Double                      = ms.map(_._1).sum / ms.size
        // Points level with each other, such as those of two calls each way between the same nodes, go in the order of their edges, the
        // same at both ends, so that their lines run side by side.
        def sorted(points: List[Spot]): List[Spot]                    = points.sortBy((at, key, ls) => (at, ls.min, key))
        def parted(split: Boolean): List[Spot]                        = sorted(shared.toList.flatMap { (key, ms) =>
          ms.groupBy((at, _) => if (split) way(at) else 0).toList.map((w, ls) => (mean(ls), (key, w), ls.map(_._2).toList))
        })
        val runs: List[Spot]                                          = {
          val all = es.map(_._2).map((at, l) => (at, l, meets(l, v))).sortBy((at, l, key) => (at, key, l))
          val cut = all.foldLeft(List.empty[List[(Double, Int, (Boolean, Int, Int))]]) {
            case (run :: rest, e) if run.headOption.exists(_._3 == e._3) => (e :: run) :: rest
            case (done, e)                                               => List(e) :: done
          }
          sorted(cut.reverse.zipWithIndex.map((run, k) => (run.map(_._1).sum / run.size, (run.head._3, k), run.map(_._2).reverse)))
        }
        // The gaps between neighbouring points, as wanted and at least, by whether each point's edges end there with their head.
        def spacing(points: List[Spot]): (List[Double], List[Double]) = {
          val headed = points.map((_, key, _) => !key._1._1)
          val pairs  = headed.zip(headed.drop(1))
          (
            pairs.map((a, b) => if (a || b) headGap else lineGap),
            pairs.map((a, b) => if (a && b) headGap else if (a || b) headLineGap else lineLineGap)
          )
        }
        val whole                                                     = parted(false)
        val limit                                                     = room.max(spacing(whole)._2.sum)
        val order                                                     =
          if (shared.size < 2) whole else List(runs, parted(true)).find(spacing(_)._2.sum <= limit).getOrElse(whole)
        val (wanted, least)                                           = spacing(order)
        val gaps                                                      =
          if (wanted.sum <= room) wanted
          else if (least.sum <= room) {
            val t = (room - least.sum) / (wanted.sum - least.sum).max(1e-9)
            wanted.zip(least).map((w, l) => l + (w - l) * t)
          } else least.map(_ * room / least.sum)
        val at                                                        = gaps.scanLeft(0.0)(_ + _)
        order.zip(at).foreach { case ((_, _, ls), a) =>
          val o = a - gaps.sum / 2
          ls.foreach(l => if (leaving) starts(l) = o else ends(l) = o)
        }
      }
      (starts.toIndexedSeq, ends.toIndexedSeq)
    }
    def chain2(s: Step): IndexedSeq[Int]                                      = IndexedSeq(arr.vertex(s.lower), arr.vertex(s.upper))
    // How far across a direct curve has turned, as a share of its turn, once it has run this share of its way along the flow: its control
    // points are half way along at either end, so it runs 1.5t - 1.5t² + t³ along and 3t² - 2t³ across at t.
    def turned(share: Double): Double                                         = {
      val goal = share.max(0).min(1)
      val t    = (0 until 40)
        .foldLeft((0.0, 1.0)) { case ((lo, hi), _) =>
          val mid = (lo + hi) / 2
          if (1.5 * mid - 1.5 * mid * mid + mid * mid * mid < goal) (mid, hi) else (lo, mid)
        }
        ._1
      3 * t * t - 2 * t * t * t
    }

    // Where an edge starts and ends, and the direct curve between them.
    def ends(s: Step, startOff: IndexedSeq[Double], endOff: IndexedSeq[Double]): (Point, Point) = (
      nodes(s.lower).center + Shapes.port(g.nodes(s.lower).kind, shapes(s.lower), mode, leaving = true, startOff(s.link)),
      nodes(s.upper).center + Shapes.port(g.nodes(s.upper).kind, shapes(s.upper), mode, leaving = false, endOff(s.link))
    )
    // Each edge leaves its node and reaches the other in a straight run along the flow, longer than an arrowhead, so that a line meets the
    // middle of its head's base wherever the head is: at the end the edge travels to, at the start of one drawn against its step, and at
    // both ends of a pair's line. Lines side by side then turn together.
    val run                                                                                     = Layout.HeadRun
    def curveOf(start: Point, finish: Point): List[Segment]                                     = {
      val from = point(along(start) + run, acrossOf(start))
      val to   = point(along(finish) - run, acrossOf(finish))
      val half = (along(to) - along(from)) / 2
      List(
        Segment.Line(start, from),
        Segment.Curve(from, point(along(from) + half, acrossOf(from)), point(along(to) - half, acrossOf(to)), to),
        Segment.Line(to, finish)
      )
    }
    // Narrow: a slotted edge whose direct curve turns out clear once everything is placed is drawn direct after all, so that it does not
    // bend around its slots: its points are then placed again for where it goes, and it stays direct if it is still clear.
    def clearOf(s: Step, startOff: IndexedSeq[Double], endOff: IndexedSeq[Double]): Boolean     = !wide && !lineless(s.link) &&
      arr.chains(s.link).size > 2 && {
        val (start, finish) = ends(s, startOff, endOff)
        val curve           = curveOf(start, finish)
        clear(if (s.reversed) curve.reverse.map(_.reverse) else curve, g.links(s.link), nodes, regions)
      }
    val (startOff, endOff)                                                                      = {
      val first   = offsets(Set.empty)
      val skipped = steps.filter(clearOf(_, first._1, first._2)).map(_.link).toSet
      if (skipped.isEmpty) first else offsets(skipped)
    }

    val conflicts = mutable.Set.empty[Int]
    val routes    = steps.map { s =>
      val link = g.links(s.link)
      // Laid on the drawn edge's line below.
      if (twins.contains(s.link)) Route(g.nodes(link.source).id, link.kind, g.nodes(link.target).id, Nil, Nil)
      else if (side(s.link)) {
        // Narrow only: straight across, at the height of the glyphs, from the host to the sink beside it.
        val (left, right) = if (host(link.target).contains(link.source)) (link.source, link.target) else (link.target, link.source)
        val a             = nodes(left).center + Point(shapes(left).glyph.right + 2, 0)
        val b             = nodes(right).center + Point(shapes(right).glyph.left - 2, 0)
        val path          = if (link.from == left) List(Segment.Line(a, b)) else List(Segment.Line(b, a))
        Route(g.nodes(link.source).id, link.kind, g.nodes(link.target).id, path, Layout.arrowhead(path))
      } else {
        val direct          = !slotted(s.link) && arr.chains(s.link).size == 2 &&
          arr.elements(arr.vertex(s.upper)).layer - arr.elements(arr.vertex(s.lower)).layer > 1
        val chain           = arr.chains(s.link)
        val (start, finish) = ends(s, startOff, endOff)
        val curve           = curveOf(start, finish)
        val skip            = !direct && clearOf(s, startOff, endOff)
        val segments        = mutable.ArrayBuffer.empty[Segment]
        if (direct || skip) segments ++= curve
        else {
          def line(a: Point, b: Point): Unit = if (along(b) > along(a)) segments += Segment.Line(a, b)
          var at                             = start
          val startL                         = arr.elements(arr.vertex(s.lower)).layer
          // The straight runs at the ends reach past their bands into the gaps when the bands are too short for them.
          val leave                          = point(bandEnd(startL).max(along(start) + run), acrossOf(at))
          line(at, leave)
          at = leave
          chain.drop(1).zipWithIndex.foreach { (e, i) =>
            val el     = arr.elements(e)
            val isLast = e == arr.vertex(s.upper)
            val q      =
              if (isLast) point(bandStart(el.layer).min(along(finish) - run), acrossOf(finish)) else point(bandStart(el.layer), acrossFor(s.link, e))
            val d      = (along(q) - along(at)) / 2
            // Leaving its node and reaching it, the curve turns a little sooner or later by the offset of its point on the node, the outer
            // of parallel curves later, so that they stay apart through the turn and, if they cross, cross at a point rather than along it.
            val turn   = math.signum(acrossOf(q) - acrossOf(at))
            val shift  =
              (if (i == 0 && !isLast) -startOff(s.link) * turn else if (isLast && i > 0) -endOff(s.link) * turn else 0.0).max(-d * 0.6).min(d * 0.6)
            segments += Segment.Curve(at, point(along(at) + d + shift, acrossOf(at)), point(along(q) - d + shift, acrossOf(q)), q)
            if (isLast) {
              line(q, finish)
              at = finish
            } else {
              val r = point(bandEnd(el.layer), acrossFor(s.link, e))
              line(q, r)
              at = r
            }
          }
        }
        // Pieces that run straight along the flow at one height merge into one line, so that an edge through aligned slots is a bend, a
        // straight run and a bend.
        val merged          = segments.toList.foldRight(List.empty[Segment]) { (piece, rest) =>
          def flat(p: Segment): Boolean = (acrossOf(p.start) - acrossOf(p.end)).abs < 0.01
          rest match {
            case next :: tail if flat(piece) && flat(next) && (acrossOf(piece.end) - acrossOf(next.start)).abs < 0.01 =>
              Segment.Line(piece.start, next.end) :: tail
            case _                                                                                                    => piece :: rest
          }
        }
        val path            = if (s.reversed) merged.reverse.map(_.reverse) else merged
        if (direct && !clear(path, link, nodes, regions)) conflicts += s.link
        Route(g.nodes(link.source).id, link.kind, g.nodes(link.target).id, path, Layout.arrowhead(path))
      }
    }

    // The other edge of a pair runs on the drawn one's line, the other way.
    val paired = routes.indices.map { i =>
      twins.get(i).flatMap(routes.lift).fold(routes(i)) { drawn =>
        val path = drawn.path.reverse.map(_.reverse)
        routes(i).copy(path = path, head = Layout.arrowhead(path), line = Some((drawn.source, drawn.kind, drawn.target)))
      }
    }

    val loops = g.loops.map { link =>
      val path = shapes(link.source).loop.map(_.shift(nodes(link.source).center))
      Route(g.nodes(link.source).id, link.kind, g.nodes(link.target).id, path, Layout.arrowhead(path))
    }

    Placed(nodes.toList, (paired ++ loops).toList, regions.toList, conflicts.toSet)
  }

  // Whether a direct curve keeps off every label (but next to its own ends), every other node's glyph and loop and every group name, with a
  // little more room than the page's constraints ask for. Channel edges, drawn dashed, keep further away.
  private def clear(path: List[Segment], link: Link, nodes: IndexedSeq[PlacedNode], regions: IndexedSeq[Region]): Boolean = {
    val points                     = path.flatMap(_.sample(1.0))
    val ends                       = List(path.headOption.map(_.start), path.lastOption.map(_.end)).flatten
    val pad                        = if (g.nodes(link.target).kind == NodeKind.Channel) 6.5 else 2.5
    def near(p: Point): Boolean    = ends.exists(e => math.hypot(p.x - e.x, p.y - e.y) < 5)
    def crosses(box: Box): Boolean = points.exists(box.contains(_, pad.max(3)))
    nodes.zipWithIndex.forall { (node, v) =>
      val own = v == link.source || v == link.target
      !node.labels
        .exists(l => points.exists(p => !(own && near(p)) && l.contains(p, pad))) &&
        (own || !crosses(node.glyph) && !node.loopBox.exists(crosses))
    } && !regions.exists(r => crosses(r.name))
  }

  // Moves the drawing to start at the margin, and centres a narrow drawing in the phone's width.
  private def normalize(nodes: List[PlacedNode], routes: List[Route], regions: List[Region]): Layout = {
    val boxes                 = nodes.map(_.box) ++ regions.map(_.box) ++ routes.flatMap(r => r.path.flatMap(s => List(Box.around(s.start), Box.around(s.end))))
    val bounds                = boxes.reduceOption(_.union(_)).getOrElse(Box(0, 0, 0, 0))
    val width                 = bounds.width + 2 * margin
    // The frame is held by weights, not fixed, so a drawing that fits may overshoot it by a rounding error.
    val fits                  = !wide && width < phoneWidth + 1
    val extra                 = if (fits) (phoneWidth - width) / 2 else 0.0
    val by                    = Point(margin - bounds.left + extra, margin - bounds.top)
    def move(p: Point): Point = p + by
    Layout(
      mode,
      if (fits) phoneWidth else width,
      bounds.height + 2 * margin,
      nodes.map(p => p.copy(center = move(p.center))),
      routes.map(r => r.copy(path = r.path.map(_.shift(by)), head = r.head.map(move))),
      regions.sortBy(_.group.value).map(r => r.copy(box = r.box.shift(by), name = r.name.shift(by)))
    )
  }
}
