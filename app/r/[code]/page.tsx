import ViewerView from "@/components/ViewerView";
import { normalizeRoomCode } from "@/lib/roomcode";

export default async function RoomPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  return <ViewerView code={normalizeRoomCode(code)} />;
}
