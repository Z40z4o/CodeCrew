import { useAppData } from "./context/AppDataContext";
import { ControlCenter } from "./features/control/ControlCenter";
import { HomeLaunchpad } from "./features/home/HomeLaunchpad";
import { LaunchMissionModal } from "./features/project/autopilot/LaunchMissionModal";
import { ProjectWorkspace } from "./features/project/ProjectWorkspace";
import { NewProjectModal, NewSpecialistModal } from "./features/shared/StudioModals";
import { NewManagerBotModal, TeamDirectory } from "./features/team/TeamDirectory";
import { AppShell } from "./layout/AppShell";
import { CommandPalette } from "./ui/CommandPalette";

export default function App() {
  const { nav } = useAppData();

  return (
    <AppShell>
      {nav.section === "home" && <HomeLaunchpad />}
      {(nav.section === "project" || nav.section === "dm") && <ProjectWorkspace />}
      {nav.section === "team" && <TeamDirectory />}
      {nav.section === "control" && <ControlCenter />}

      {/* Global Studio Overlays */}
      <CommandPalette />
      <NewProjectModal />
      <NewSpecialistModal />
      <NewManagerBotModal />
      <LaunchMissionModal />
    </AppShell>
  );
}
