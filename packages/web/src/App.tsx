import { useEffect, useState } from "react";
import { Home } from "./pages/Home.tsx";
import { WorldPage } from "./pages/World.tsx";
import { TablePage } from "./pages/Table.tsx";
import { Credits } from "./pages/Credits.tsx";
import { Arrive } from "./pages/Arrive.tsx";
import { Toasts } from "./components/ui.tsx";
import { LoadingScreen } from "./components/LoadingScreen.tsx";
import { useInterval, useRoute, useSignal } from "./lib/store.ts";
import { brain, refreshResources, refreshSession, resources, session } from "./lib/session.ts";

export function App() {
  const route = useRoute();
  const s = useSignal(session);
  const res = useSignal(resources);
  const [, setTick] = useState(0);
  useEffect(() => { void refreshSession().then(refreshResources).then(() => setTick((x) => x + 1)); }, []);
  const onTable = route[0] === "t";
  useInterval(() => void refreshResources(), onTable || !s.host ? null : res?.transition || brain(res) === "loading" ? 1500 : 10000);

  let page;
  if (route[0] === "w" && route[1]) page = <WorldPage key={route[1]} id={route[1]} tab={route[2] ?? "overview"} sub={route[3]} />;
  else if (onTable && route[1]) page = <TablePage code={route[1]} />;
  else if (route[0] === "credits") page = <Credits />;
  else if (route[0] === "arrive") page = <Arrive />;
  else page = <Home />;

  return (
    <>
      {page}
      {!onTable && res?.transition && <LoadingScreen state={res} />}
      <Toasts />
    </>
  );
}
