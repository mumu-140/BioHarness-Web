# usage: r <step-id> <cmd...>   (source this file)
# runs cmd, saves full stdout/stderr/exit into $SIMDIR/<step-id>.{out,err,rc}
# and appends the command to sim/commands.log
SIMDIR="${SIMDIR:?set SIMDIR to the directory that receives <step-id>.{out,err,rc}}"
r() {
  local id="$1"; shift
  printf '%s\t%s\n' "$id" "$*" >> $SIMDIR/commands.log
  "$@" > $SIMDIR/$id.out 2> $SIMDIR/$id.err
  local rc=$?
  echo $rc > $SIMDIR/$id.rc
  echo "### [$id] rc=$rc :: $*"
  head -c ${SHOW:-1500} $SIMDIR/$id.out; echo
  [ -s $SIMDIR/$id.err ] && { echo "--- stderr"; head -c 1500 $SIMDIR/$id.err; echo; }
  return 0
}
