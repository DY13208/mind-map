import LogicalStructure from './LogicalStructure'
import compactLayoutConfig from './compactLayoutConfig'
import { asyncRun } from '../utils'
import { walkLayoutInSlices } from '../utils/layoutSlices'

// Pack complete branches with small gaps, keeping each parent centered on its
// own children. Compactness must not disconnect the visual hierarchy.
class CompactStructure extends LogicalStructure {
  constructor(renderer) {
    super(renderer)
    this.compactConfig = compactLayoutConfig
    this.busXByNode = new Map()
    this.obstacleRightByNode = new Map()
    this.armOffsetsByNode = new Map()
    this.placedConnectorRoutes = []
  }

  getMarginX() {
    return this.compactConfig.levelGap
  }

  getMarginY(layerIndex) {
    return layerIndex === 1
      ? this.compactConfig.siblingGap
      : this.compactConfig.childGap
  }

  doLayout(callback) {
    if (this.mindMap.opt.openPerformance && !this.renderer._syncLayoutForResize) {
      const generation = this.renderer._renderGeneration
      const cancelled = () => generation !== this.renderer._renderGeneration
      this.computedBaseValue((...args) => walkLayoutInSlices(args, { cancelled })).then(completed => {
        if (!completed || cancelled()) return
        this.computedTopValue()
        callback(this.root)
      }).catch(error => this.mindMap.opt.errorHandler('layout_error', error))
      return
    }
    const tasks = [
      () => this.computedBaseValue(),
      () => this.computedTopValue(),
      () => callback(this.root)
    ]
    if (this.renderer._syncLayoutForResize) {
      this.renderer._syncLayoutForResize = false
      tasks.forEach(task => task())
    } else {
      asyncRun(tasks)
    }
  }

  computedBaseValue(walker) {
    const prepared = super.computedBaseValue(walker)
    if (prepared && typeof prepared.then === 'function') {
      return prepared.then(completed => {
        if (!completed) return false
        this.computeCompactBaseValue()
        return true
      })
    }
    this.computeCompactBaseValue()
  }

  computeCompactBaseValue() {
    const levels = []
    this.componentByNode = new Map()
    const queue = [{ node: this.root, depth: 0, component: this.root }]
    for (let i = 0; i < queue.length; i++) {
      const { node, depth, component } = queue[i]
      if (!node) continue
      const currentComponent = node.getData('isFloating') ? node : component
      this.componentByNode.set(node, currentComponent)
      if (!levels[depth]) levels[depth] = []
      levels[depth].push(node)
      if (node.getData('expand') !== false) {
        const children = node.children || []
        children.forEach(child => {
          queue.push({ node: child, depth: depth + 1, component: currentComponent })
        })
      }
    }
    this.levels = levels
  }

  nodeHeight(node) {
    const height = Number(node.height)
    return Math.max(
      Number.isFinite(height) ? height : 0,
      this.compactConfig.nodeMinHeight
    )
  }

  getBranchChildren(node) {
    return (node.children || []).filter(child => !child.getData('isFloating'))
  }

  // Floating themes share document storage, but each has its own layout.
  getLayoutComponent(node) {
    if (this.componentByNode && this.componentByNode.has(node)) {
      return this.componentByNode.get(node)
    }
    if (node.getData('isFloating')) return node
    return node.parent ? this.getLayoutComponent(node.parent) : this.root
  }

  computedTopValue() {
    const levels = this.levels || []
    const branchHeights = new Map()
    this.obstacleRightByNode = new Map()
    this.busXByNode = new Map()
    this.armOffsetsByNode = new Map()
    this.placedConnectorRoutes = []

    // Measure bottom-up so a deep branch cannot push its descendants away
    // from a parent that has already been squeezed between its siblings.
    for (let depth = levels.length - 1; depth >= 0; depth--) {
      const gap = this.getMarginY(depth + 1)
      ;(levels[depth] || []).forEach(node => {
        const children = node.getData('expand') === false ? [] : this.getBranchChildren(node)
        const childrenHeight = children.reduce((sum, child) => {
          return sum + branchHeights.get(child)
        }, 0) + Math.max(0, children.length - 1) * gap
        const summaryHeight = typeof node.checkHasVisibleGeneralization === 'function' &&
          node.checkHasVisibleGeneralization()
          ? node.childrenAreaHeight2 || 0
          : 0
        branchHeights.set(node, Math.max(this.nodeHeight(node), childrenHeight, summaryHeight))
      })
    }

    for (let depth = 1; depth < levels.length; depth++) {
      const groups = []
      ;(levels[depth - 1] || []).forEach(parent => {
        const children = parent.getData('expand') === false ? [] : this.getBranchChildren(parent)
        if (!children.length) return
        const gap = this.getMarginY(depth)
        const height = children.reduce((sum, child) => {
          return sum + branchHeights.get(child)
        }, 0) + (children.length - 1) * gap
        let top = parent.top + parent.height / 2 - height / 2
        children.forEach(child => {
          const branchHeight = branchHeights.get(child)
          if (!child.hasCustomPosition()) {
            child.top = top + (branchHeight - child.height) / 2
          }
          top += branchHeight + gap
        })
        groups.push({ parent, children })
      })
      this.positionChildGroups(levels.slice(0, depth).flat(), groups)
      this.assignConnectorLanes(depth - 1)
    }
  }

  // Place each branch beside its own parent. Nodes in the branch's Y range
  // reserve space for both the child nodes and distinct connector lanes.
  positionChildGroups(obstacles, groups) {
    const nodeUseLineStyle = this.mindMap.themeConfig.nodeUseLineStyle
    const spans = groups.map(({ parent, children }) => {
      const sourceY = parent.top + parent.height / 2 +
        (nodeUseLineStyle && !parent.isRoot ? parent.height / 2 : 0)
      const childYs = children.map(child => {
        return child.top + child.height / 2 +
          (nodeUseLineStyle ? child.height / 2 : 0)
      })
      return {
        component: this.getLayoutComponent(parent),
        min: childYs.reduce((min, y) => Math.min(min, y), sourceY),
        max: childYs.reduce((max, y) => Math.max(max, y), sourceY)
      }
    })
    const { alwaysShowExpandBtn, notShowExpandBtn } = this.mindMap.opt
    groups.forEach((group, index) => {
      const { parent, children } = group
      const component = this.getLayoutComponent(parent)
      const top = children.reduce((min, child) => Math.min(min, child.top), parent.top)
      const bottom = children.reduce((max, child) => {
        return Math.max(max, child.top + child.height)
      }, parent.top + parent.height)
      const obstacleRight = obstacles.reduce((right, node) => {
        if (this.getLayoutComponent(node) !== component ||
          node.top >= bottom || node.top + node.height <= top) return right
        const badgeWidth = node.getData('expand') === false &&
          typeof node.getExpandBtnOuterWidth === 'function'
          ? node.getExpandBtnOuterWidth()
          : 0
        return Math.max(right, node.left + node.width + badgeWidth)
      }, parent.left + parent.width)
      this.obstacleRightByNode.set(parent, obstacleRight)
      const overlapping = spans.filter(span => {
        return span.component === component &&
          span.min < spans[index].max && span.max > spans[index].min
      }).length
      const expandReserve = alwaysShowExpandBtn && !notShowExpandBtn &&
        parent.layerIndex > 0 ? parent.expandBtnSize || 0 : 0
      const gap = Math.max(
        this.compactConfig.levelGap,
        expandReserve + this.compactConfig.connectorMargin * 2 +
          overlapping * this.compactConfig.connectorLaneGap
      )
      const childLeft = obstacleRight + gap
      children.forEach(child => {
        if (!child.hasCustomPosition()) {
          child.left = childLeft
          child._compactAutoColumn = true
        }
      })
    })
  }

  // Different parents need separate bus lanes. Order those lanes by the
  // actual parent/child Y coordinates, minimizing crossings between another
  // branch's horizontal arm and this branch's vertical trunk.
  assignConnectorLanes(onlyDepth = null) {
    if (onlyDepth === null || onlyDepth === 0) {
      this.busXByNode = new Map()
      this.armOffsetsByNode = new Map()
      this.placedConnectorRoutes = []
    }
    const nodeUseLineStyle = this.mindMap.themeConfig.nodeUseLineStyle
    const levels = this.levels || []
    levels.forEach((nodes, depth) => {
      if (onlyDepth !== null && depth !== onlyDepth) return
      const routes = nodes.filter(node => {
        return node.getData('expand') !== false && this.getBranchChildren(node).length
      }).map(node => {
        const children = this.getBranchChildren(node)
        const sourceY = node.top + node.height / 2 +
          (nodeUseLineStyle && !node.isRoot ? node.height / 2 : 0)
        const childYs = children.map(child => {
          return child.top + child.height / 2 +
            (nodeUseLineStyle ? child.height / 2 : 0)
        })
        return {
          node,
          component: this.getLayoutComponent(node),
          children,
          childLeft: children.reduce((min, child) => Math.min(min, child.left), Infinity),
          sourceY,
          childYs,
          minY: childYs.reduce((min, y) => Math.min(min, y), sourceY),
          maxY: childYs.reduce((max, y) => Math.max(max, y), sourceY)
        }
      })
      if (!routes.length) return
      const inRange = (y, route) => y >= route.minY && y <= route.maxY
      const costCache = new Map()
      const crossingCost = (leftRoute, rightRoute) => {
        if (leftRoute.component !== rightRoute.component) return 0
        let row = costCache.get(leftRoute)
        if (!row) {
          row = new Map()
          costCache.set(leftRoute, row)
        }
        if (row.has(rightRoute)) return row.get(rightRoute)
        const sourceCrossing = inRange(rightRoute.sourceY, leftRoute) ? 1 : 0
        const childCrossings = leftRoute.childYs.reduce((count, y) => {
          return count + (inRange(y, rightRoute) ? 1 : 0)
        }, 0)
        const cost = sourceCrossing + childCrossings
        row.set(rightRoute, cost)
        return cost
      }
      const ordered = []
      routes.forEach(route => {
        let bestPosition = ordered.length
        let cost = ordered.reduce((sum, other) => {
          return sum + crossingCost(other, route)
        }, 0)
        let bestCost = cost
        for (let position = ordered.length - 1; position >= 0; position--) {
          const other = ordered[position]
          cost += crossingCost(route, other) - crossingCost(other, route)
          if (cost < bestCost) {
            bestCost = cost
            bestPosition = position
          }
        }
        ordered.splice(bestPosition, 0, route)
      })
      let changed = true
      while (changed) {
        changed = false
        for (let i = 0; i < ordered.length - 1; i++) {
          if (crossingCost(ordered[i + 1], ordered[i]) <
            crossingCost(ordered[i], ordered[i + 1])) {
            const current = ordered[i]
            ordered[i] = ordered[i + 1]
            ordered[i + 1] = current
            changed = true
          }
        }
      }
      const { alwaysShowExpandBtn, notShowExpandBtn } = this.mindMap.opt
      const crossingCount = (vertical, horizontal) => {
        if (horizontal.y <= vertical.minY || horizontal.y >= vertical.maxY) return 0
        return vertical.busX > Math.min(horizontal.from, horizontal.to) &&
          vertical.busX < Math.max(horizontal.from, horizontal.to) ? 1 : 0
      }
      const arms = route => [
        { y: route.sourceY + (route.sourceOffset || 0), from: route.sourceRight, to: route.busX },
        ...route.childYs.map((y, index) => ({
          y: y + ((route.childOffsets || [])[index] || 0),
          from: route.busX,
          to: route.childLeft
        }))
      ]
      const armConflict = (arm, other) => {
        const left = Math.max(Math.min(arm.from, arm.to), Math.min(other.from, other.to))
        const right = Math.min(Math.max(arm.from, arm.to), Math.max(other.from, other.to))
        return right - left > 1 && Math.abs(arm.y - other.y) < 3
      }
      const hitsNode = (segment, target) => {
        const left = target.left + 1
        const right = target.left + target.width - 1
        const top = target.top + 1
        const bottom = target.top + target.height - 1
        if (segment.y1 === segment.y2) {
          return segment.y1 > top && segment.y1 < bottom &&
            Math.max(segment.x1, segment.x2) > left &&
            Math.min(segment.x1, segment.x2) < right
        }
        return segment.x1 > left && segment.x1 < right &&
          Math.max(segment.y1, segment.y2) > top &&
          Math.min(segment.y1, segment.y2) < bottom
      }
      // Obstacle probes only ever need a node whose strict `left` bound is on
      // the correct side of the candidate segment. Index each layout component
      // by left once per depth so a wide sibling band cannot make every arm
      // rescan the whole level. Order of the original visible list is untouched.
      // Invariant: within one assignConnectorLanes call, node.left only grows
      // (`route.childLeft += shift` moves children right by a positive shift),
      // so cached left <= live left. The cached-left prefix is therefore a
      // conservative superset of nodes matching the strict `segment > left`
      // predicate, and hitsNode() still decides each candidate exactly.
      const componentNodes = new Map()
      levels.slice(0, depth + 2).flat().forEach(other => {
        const otherComponent = this.getLayoutComponent(other)
        if (!componentNodes.has(otherComponent)) componentNodes.set(otherComponent, [])
        componentNodes.get(otherComponent).push(other)
      })
      const componentIndex = new Map()
      componentNodes.forEach((nodes, otherComponent) => {
        const decorated = nodes.map(other => ({ node: other, left: other.left }))
        decorated.sort((a, b) => a.left - b.left)
        componentIndex.set(otherComponent, { nodes: decorated.map(item => item.node), lefts: decorated.map(item => item.left) })
      })
      const leftBound = (lefts, value) => {
        let low = 0
        let high = lefts.length
        while (low < high) {
          const middle = (low + high) >> 1
          if (lefts[middle] < value) low = middle + 1
          else high = middle
        }
        return low
      }
      ordered.forEach(route => {
        const { node, component } = route
        const placed = this.placedConnectorRoutes.filter(other => other.component === component)
        const visibleNodes = levels.slice(0, depth + 2).flat().filter(other => {
          return this.getLayoutComponent(other) === component
        })
        const indexed = componentIndex.get(component) || { nodes: [], lefts: [] }
        const sortedNodes = indexed.nodes
        const sortedLefts = indexed.lefts
        const childSet = new Set(route.children)
        const hitsAnyObstacle = (segment, target) => {
          const limit = segment.y1 === segment.y2
            ? Math.max(segment.x1, segment.x2)
            : segment.x1
          for (let position = leftBound(sortedLefts, limit) - 1; position >= 0; position--) {
            const other = sortedNodes[position]
            if (other !== node && other !== target && hitsNode(segment, other)) return true
          }
          return false
        }
        const expandBtnSize = alwaysShowExpandBtn && !notShowExpandBtn && depth > 0
          ? node.expandBtnSize || 0
          : 0
        route.sourceRight = node.left + node.width + expandBtnSize
        const obstacleRight = this.obstacleRightByNode.get(node) || node.left + node.width
        const minX = Math.max(route.sourceRight, obstacleRight) +
          this.compactConfig.connectorMargin
        let best = null
        let attempts = 0
        while (attempts <= placed.length + 2) {
          const maxX = route.childLeft - this.compactConfig.connectorMargin
          const middle = (minX + maxX) / 2
          const candidates = [middle, minX, maxX]
          placed.forEach(other => {
            const markers = [other.busX, other.sourceRight, other.childLeft]
            markers.forEach(x => {
              candidates.push(
                x - this.compactConfig.connectorLaneGap,
                x + this.compactConfig.connectorLaneGap
              )
            })
          })
          visibleNodes.forEach(other => {
            if (other === node || childSet.has(other)) return
            candidates.push(
              other.left - this.compactConfig.connectorMargin,
              other.left + other.width + this.compactConfig.connectorMargin
            )
          })
          for (const x of candidates) {
            if (x < minX || x > maxX) continue
            const nearby = placed.some(other => {
              return route.minY < other.maxY && route.maxY > other.minY &&
                Math.abs(x - other.busX) < this.compactConfig.connectorLaneGap
            })
            if (nearby) continue
            route.busX = x
            const routeArms = arms(route)
            const verticalSegment = { x1: x, y1: route.minY, x2: x, y2: route.maxY }
            let nodeCollisions = 0
            for (let position = leftBound(sortedLefts, x) - 1; position >= 0; position--) {
              const other = sortedNodes[position]
              if (other !== node && !childSet.has(other) && hitsNode(verticalSegment, other)) nodeCollisions++
            }
            const lineCollisions = placed.reduce((count, other) => {
              const otherArms = arms(other)
              return count + otherArms.reduce((sum, arm) => sum + crossingCount(route, arm), 0) +
                routeArms.reduce((sum, arm) => sum + crossingCount(other, arm), 0)
            }, 0)
            const collisions = nodeCollisions + lineCollisions
            const score = nodeCollisions * 100000 + lineCollisions * 10000 + Math.abs(x - middle)
            if (!best || score < best.score) best = { x, score, collisions }
            // All score terms are nonnegative, so zero is the global minimum.
            if (score === 0) break
          }
          if (best && best.collisions === 0) break
          if (route.children.some(child => child.hasCustomPosition())) break
          const previousX = placed.reduce((max, other) => {
            return route.minY < other.maxY && route.maxY > other.minY
              ? Math.max(max, other.busX)
              : max
          }, minX)
          const requiredLeft = previousX + this.compactConfig.connectorLaneGap +
            this.compactConfig.connectorMargin
          const shift = Math.max(
            this.compactConfig.connectorLaneGap,
            requiredLeft - route.childLeft
          )
          route.childLeft += shift
          route.children.forEach(child => { child.left += shift })
          best = null
          attempts++
        }
        route.busX = best
          ? best.x
          : Math.max(minX, route.childLeft - this.compactConfig.connectorMargin)
        // Coincident horizontal arms cannot be separated by moving the vertical
        // bus alone. Give only the colliding arms a short local dogleg.
        // Moving a bus cannot solve collinear arms. Keep lane selection about
        // trunk crossings, then resolve horizontal overlap at the arm itself.
        const existingArms = placed.flatMap(arms)
        const offsets = [0]
        for (let distance = 6; distance <= 60; distance += 6) {
          offsets.push(-distance, distance)
        }
        const chooseOffset = (arm, target, isSource) => {
          for (const offset of offsets) {
            const candidate = { ...arm, y: arm.y + offset }
            if (existingArms.some(other => armConflict(candidate, other))) continue
            const stubX = isSource
              ? Math.min(route.busX - 2, arm.from + 6)
              : Math.max(route.busX + 2, arm.to - 6)
            const useDogleg = offset !== 0 && (isSource
              ? stubX > arm.from : stubX < arm.to)
            if (offset !== 0 && !useDogleg) continue
            const segments = useDogleg
              ? isSource
                ? [
                    { x1: arm.from, y1: arm.y, x2: stubX, y2: arm.y },
                    { x1: stubX, y1: arm.y, x2: stubX, y2: candidate.y },
                    { x1: stubX, y1: candidate.y, x2: arm.to, y2: candidate.y }
                  ]
                : [
                    { x1: arm.from, y1: candidate.y, x2: stubX, y2: candidate.y },
                    { x1: stubX, y1: candidate.y, x2: stubX, y2: arm.y },
                    { x1: stubX, y1: arm.y, x2: arm.to, y2: arm.y }
                  ]
              : [{ x1: arm.from, y1: arm.y, x2: arm.to, y2: arm.y }]
            if (segments.some(segment => hitsAnyObstacle(segment, target))) {
              continue
            }
            if (placed.some(other => segments.some(segment => {
              return segment.y1 === segment.y2 && crossingCount(other, {
                y: segment.y1, from: segment.x1, to: segment.x2
              })
            }))) continue
            return offset
          }
          return 0
        }
        route.sourceOffset = chooseOffset({
          y: route.sourceY,
          from: route.sourceRight,
          to: route.busX
        }, null, true)
        route.childOffsets = route.childYs.map((y, index) => chooseOffset({
          y,
          from: route.busX,
          to: route.childLeft
        }, route.children[index], false))
        const routedYs = [route.sourceY + route.sourceOffset,
          ...route.childYs.map((y, index) => y + route.childOffsets[index])]
        route.minY = Math.min(...routedYs)
        route.maxY = Math.max(...routedYs)
        this.armOffsetsByNode.set(node, {
          source: route.sourceOffset,
          children: node.children.map(child => route.childOffsets[route.children.indexOf(child)] || 0)
        })
        this.busXByNode.set(node, route.busX)
        this.placedConnectorRoutes.push(route)
      })
    })
  }

  // The elbow sits in the gap between complete depth columns. The inherited
  // elbow would use each parent's width and could run through a wider sibling.
  renderLineStraight(node, lines, style) {
    const children = this.getBranchChildren(node)
    if (!children.length) {
      lines.forEach(line => {
        if (line.plot) line.plot('M 0,0')
        if (line.hide) line.hide()
      })
      return []
    }
    const { left, top, width, height, layerIndex } = node
    const { alwaysShowExpandBtn, notShowExpandBtn } = this.mindMap.opt
    const expandBtnSize = alwaysShowExpandBtn && !notShowExpandBtn && layerIndex > 0
      ? node.expandBtnSize
      : 0
    const childLeft = children[0] && children[0].left
    const busX = this.busXByNode.has(node)
      ? this.busXByNode.get(node)
      : Number.isFinite(childLeft)
        ? left + width + (childLeft - left - width) / 2
        : left + width + this.compactConfig.levelGap / 2
    const nodeUseLineStyle = this.mindMap.themeConfig.nodeUseLineStyle
    const y1 = top + height / 2 + (nodeUseLineStyle && !node.isRoot ? height / 2 : 0)
    const x1 = left + width + expandBtnSize
    const trunkX = Math.max(x1, busX)
    const armOffsets = this.armOffsetsByNode.get(node) || { source: 0, children: [] }
    const branches = []
    node.children.forEach((item, index) => {
      if (item.getData('isFloating')) {
        if (lines[index]) {
          if (lines[index].plot) lines[index].plot('M 0,0')
          if (lines[index].hide) lines[index].hide()
        }
        return
      }
      if (this.renderReversedHorizontalLine(
        node, item, lines[index], style, 'straight', false
      )) return
      const y2 = item.top + item.height / 2 + (nodeUseLineStyle ? item.height / 2 : 0)
      const x2 = item.left + (nodeUseLineStyle ? item.width : 0)
      branches.push({ item, index, x2, y2,
        offset: armOffsets.children[index] || 0 })
    })
    if (!branches.length) return
    const sourceY = y1 + armOffsets.source
    const topY = branches.reduce((min, branch) => Math.min(min, branch.y2 + branch.offset), sourceY)
    const bottomY = branches.reduce((max, branch) => Math.max(max, branch.y2 + branch.offset), sourceY)
    const sourceStubX = Math.min(trunkX - 2, x1 + 6)
    const hasSourceStub = !!armOffsets.source && sourceStubX > x1
    const sourcePoints = hasSourceStub
      ? [[x1, y1], [sourceStubX, y1], [sourceStubX, sourceY], [trunkX, sourceY]]
      : [[x1, y1], [trunkX, y1]]
    const childPoints = ({ x2, y2, offset }) => {
      const childArmY = y2 + offset
      const childStubX = Math.max(trunkX + 2, x2 - 6)
      return offset && childStubX < x2
        ? [[trunkX, childArmY], [childStubX, childArmY], [childStubX, y2], [x2, y2]]
        : [[trunkX, y2], [x2, y2]]
    }
    if (!this.useSharedTrunk(branches.map(branch => branch.item))) {
      // Each child gets one continuous subpath from the parent, with rounded
      // corners, so the stroke joins cleanly instead of butting square ends.
      // At a T-junction (children above and below the stub) the stub corner
      // stays square: rounding it both ways would leave a brace-like bump.
      const armYs = branches.map(branch => branch.y2 + branch.offset)
      const junction = armYs.some(y => y < sourceY) && armYs.some(y => y > sourceY)
        ? sourcePoints[sourcePoints.length - 1]
        : null
      branches.forEach(({ item, index, x2, y2, offset }) => {
        const points = [...sourcePoints, ...childPoints({ x2, y2, offset })]
        const path = this.buildRoundedPolyline(points, this.getConnectorLineWidth
          ? this.getConnectorLineWidth(item) : 0, true, junction)
        this.setLineStyle(style, lines[index], path, item)
        this.setConnectorLinecap(lines[index], 'butt')
      })
      return
    }
    // Shared-trunk fallback (dashed, translucent or mixed colours): the trunk is
    // painted once. The first child's path is a single continuous subpath that
    // retraces along the trunk; round caps hide the joins of the other arms.
    branches.forEach(({ item, index, x2, y2, offset }, branchIndex) => {
      const arm = childPoints({ x2, y2, offset })
      const points = branchIndex === 0
        ? [...sourcePoints, [trunkX, topY], [trunkX, bottomY], ...arm]
        : arm
      const path = this.buildRoundedPolyline(points, 0, false)
      this.setLineStyle(style, lines[index], path, item)
      this.setConnectorLinecap(lines[index], 'round')
    })
  }

  // Style lookup mirroring MindMapNode.styleLine.
  getConnectorStyle(childNode, prop) {
    if (!childNode) return undefined
    const getName = this.mindMap.opt && this.mindMap.opt.enableInheritAncestorLineStyle
      ? 'getSelfInhertStyle'
      : 'getSelfStyle'
    let value = typeof childNode[getName] === 'function' ? childNode[getName](prop) : undefined
    if ((value === undefined || value === null || value === '') && typeof childNode.getStyle === 'function') {
      value = childNode.getStyle(prop, true)
    }
    return value
  }

  // Overlapping per-child paths are only invisible for solid, opaque lines of
  // one colour; otherwise keep a single shared trunk.
  useSharedTrunk(children) {
    const isTranslucent = color => {
      if (typeof color !== 'string') return false
      const c = color.trim().toLowerCase()
      if (c === 'transparent') return true
      const rgba = c.match(/^rgba\(([^)]+)\)$/)
      if (rgba) {
        const alpha = Number(rgba[1].split(',')[3])
        return Number.isFinite(alpha) && alpha < 1
      }
      return /^#([0-9a-f]{4}|[0-9a-f]{8})$/.test(c) &&
        !/^#(?:[0-9a-f]{3}f|[0-9a-f]{6}ff)$/.test(c)
    }
    const colors = new Set()
    for (const child of children) {
      const dash = this.getConnectorStyle(child, 'lineDasharray')
      if (dash && dash !== 'none' && String(dash).trim() !== '0') return true
      const color = this.getConnectorStyle(child, 'lineColor')
      if (isTranslucent(color)) return true
      if (color !== undefined && color !== null) colors.add(String(color).trim().toLowerCase())
    }
    return colors.size > 1
  }

  // One continuous subpath through the points; interior corners are rounded
  // with Base.getFoldLineRadius when a positive lineRadius is configured.
  buildRoundedPolyline(rawPoints, lineWidth = 0, round = true, sharpPoint = null) {
    const points = []
    rawPoints.forEach(point => {
      const last = points[points.length - 1]
      if (last && last[0] === point[0] && last[1] === point[1]) return
      points.push(point)
    })
    const fmt = point => `${point[0]},${point[1]}`
    if (!points.length) return 'M 0,0'
    const lineRadius = Number(this.mindMap.themeConfig && this.mindMap.themeConfig.lineRadius) || 0
    const canRound = round && lineRadius > 0 && typeof this.getFoldLineRadius === 'function'
    let d = `M ${fmt(points[0])}`
    for (let k = 1; k < points.length - 1; k++) {
      const prev = points[k - 1]
      const cur = points[k]
      const next = points[k + 1]
      const collinear = (prev[0] === cur[0] && cur[0] === next[0]) ||
        (prev[1] === cur[1] && cur[1] === next[1])
      const sharp = !!sharpPoint && cur[0] === sharpPoint[0] && cur[1] === sharpPoint[1]
      const r = canRound && !collinear && !sharp
        ? this.getFoldLineRadius(prev, cur, next, lineRadius, lineWidth)
        : 0
      if (r > 0) {
        const toward = (from, to) => {
          const len = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1
          return [from[0] + (to[0] - from[0]) * r / len, from[1] + (to[1] - from[1]) * r / len]
        }
        d += ` L ${fmt(toward(cur, prev))} Q ${fmt(cur)} ${fmt(toward(cur, next))}`
      } else {
        d += ` L ${fmt(cur)}`
      }
    }
    if (points.length > 1) d += ` L ${fmt(points[points.length - 1])}`
    return d
  }

  setConnectorLinecap(line, cap) {
    if (line && typeof line.attr === 'function') line.attr('stroke-linecap', cap)
  }
}

export default CompactStructure
