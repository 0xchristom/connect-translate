import { createRoot } from "react-dom/client";
import { Phrasebook } from "./components/phrasebook";
import "./styles.css";
createRoot(document.getElementById("offline-root")!).render(<Phrasebook />);
