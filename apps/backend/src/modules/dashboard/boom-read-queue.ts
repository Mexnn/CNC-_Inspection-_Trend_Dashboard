type Member = (value: unknown) => void;
type Group = {
  controller: AbortController;
  members: Set<Member>;
  dispatch: ReturnType<typeof setTimeout>;
  deadline: ReturnType<typeof setTimeout>;
  started: boolean;
};

export function createBoomReadQueue({
  windowMs=2, timeoutMs=5000, maxGroups=2, maxMembers=8,
} = {}) {
  const waiting = new Map<string,Group>();
  let groups = 0;

  function removeWaiting(key:string,group:Group) {
    if (waiting.get(key) === group) waiting.delete(key);
  }
  function stop(key:string,group:Group) {
    group.controller.abort();
    clearTimeout(group.deadline);
    clearTimeout(group.dispatch);
    removeWaiting(key,group);
    // Keep an active slot until its adapter actually finishes unwinding.
    if (!group.started) groups--;
    for (const member of group.members) member(null);
  }

  return {
    read<T>(key:string,signal:AbortSignal,execute:(signal:AbortSignal)=>Promise<T>):Promise<T|null> {
      if (signal.aborted) return Promise.resolve(null);
      let group=waiting.get(key);
      if (!group) {
        if (groups>=maxGroups) return Promise.resolve(null);
        const batch:Group={
          controller:new AbortController(), members:new Set(), started:false,
          dispatch:setTimeout(()=>{
            removeWaiting(key,batch);
            batch.started=true;
            void Promise.resolve().then(()=>execute(batch.controller.signal)).then(
              value=>finish(value),()=>finish(null),
            );
          },windowMs),
          deadline:setTimeout(()=>stop(key,batch),timeoutMs),
        };
        const finish=(value:unknown)=>{
          clearTimeout(batch.deadline);
          groups--;
          for (const member of batch.members) member(batch.controller.signal.aborted ? null : value);
        };
        groups++;
        waiting.set(key,batch);
        group=batch;
      }
      if (group.members.size>=maxMembers) return Promise.resolve(null);
      const batch=group;
      return new Promise<T|null>(resolve=>{
        const finish:Member=value=>{
          signal.removeEventListener('abort',cancel);
          batch.members.delete(finish);
          resolve(value as T|null);
        };
        const cancel=()=>{
          finish(null);
          if (!batch.members.size) stop(key,batch);
        };
        batch.members.add(finish);
        signal.addEventListener('abort',cancel,{once:true});
      });
    },
  };
}
