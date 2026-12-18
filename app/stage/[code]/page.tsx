import StageView from "@/components/StageView";
import { normalizeRoomCode } from "@/lib/roomcode";

export default async function StagePage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  return <StageView code={normalizeRoomCode(code)} />;
}
