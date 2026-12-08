
/-! Expositions extractor (v0.1.0). Appended to a proof file; logs one message
`EXPOSITIONS_GRAPH {root, nodes, premises}` describing the file's declaration graph. -/
open Lean Elab Command Meta in
run_cmd do
  let env ← getEnv
  -- Constants added by this file (not imported).
  let locals : NameSet := env.constants.map₂.foldl (fun s n _ => s.insert n) {}
  -- Compiler- and elaborator-generated helpers: never nodes, but followed through to what they use.
  let auxSuffix (s : String) : Bool :=
    let num (p : String) := s.startsWith p && (s.drop p.length).all Char.isDigit && s.length > p.length
    num "eq_" || num "proof_" || num "match_" || num "_proof_" ||
      ["eq_def", "eq_unfold", "induct", "sizeOf_spec", "inj", "injEq", "brecOn", "below", "ibelow",
       "binductionOn", "recOn", "casesOn", "noConfusion", "noConfusionType", "rec", "ctorIdx"].contains s
  -- `private` declarations live under an internal `_private.<module>.<n>` prefix: judge and print
  -- them by their user-facing name, or every private lemma would be hidden as a helper.
  let userName (n : Name) : Name := (privateToUserName? n).getD n
  let isAux (n : Name) : Bool :=
    (userName n).isInternal || isAuxRecursor env n || isNoConfusion env n || Lean.Meta.isMatcherCore env n ||
      (match n with | .str _ s => auxSuffix s | _ => false)
  let uses (n : Name) : Array Name :=
    match env.find? n with
    | some ci => ci.getUsedConstantsAsSet.toArray
    | none => #[]
  -- Local nodes `n` reaches (through aux helpers), and the imported constants it reaches.
  let reach (n : Name) : NameSet × NameSet := Id.run do
    let mut stack := uses n
    let mut seen : NameSet := {}
    let mut deps : NameSet := {}
    let mut prem : NameSet := {}
    while !stack.isEmpty do
      let m := stack.back!
      stack := stack.pop
      if seen.contains m || m == n then continue
      seen := seen.insert m
      if locals.contains m then
        if isAux m then stack := stack ++ uses m else deps := deps.insert m
      else
        prem := prem.insert m
    return (deps, prem)
  let sortNames (s : NameSet) : Array String := (s.toArray.map (toString ∘ userName)).qsort (· < ·)
  let nodeNames := (locals.toArray.filter (fun n => !isAux n)).qsort (fun a b => toString (userName a) < toString (userName b))
  let mut nodes : Array Json := #[]
  let mut premises : NameSet := {}
  for n in nodeNames do
    let some ci := env.find? n | continue
    let (deps, prem) := reach n
    premises := prem.foldl (·.insert ·) premises
    let kind := match ci with
      | .thmInfo _ => "theorem"
      | .defnInfo _ => "def"
      | _ => "other"
    let stmt ← liftTermElabM do return (← ppExpr ci.type).pretty
    nodes := nodes.push <| Json.mkObj [
      ("id", toJson (toString (userName n))), ("kind", toJson kind), ("statement", toJson stmt),
      ("deps", toJson (sortNames deps))]
  -- The main theorem: OMA.solution proves the conjecture, OMA.disproof refutes it.
  let root := if env.contains `OMA.solution then "OMA.solution" else "OMA.disproof"
  let out := Json.mkObj [
    ("root", toJson root), ("nodes", Json.arr nodes), ("premises", toJson (sortNames premises))]
  logInfo m!"EXPOSITIONS_GRAPH {out.compress}"
