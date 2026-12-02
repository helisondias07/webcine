import React, { useRef, useState } from "react";
import { Button, Modal, Stack, Text, TextInput } from "@mantine/core";
import { IconCopy } from "@tabler/icons-react";

export const InviteModal = ({
  closeInviteModal,
}: {
  closeInviteModal: () => void;
}) => {
  const [copyStatus, setCopyStatus] = useState<"idle" | "copying" | "copied" | "failed">("idle");
  const linkInput = useRef<HTMLInputElement>(null);
  const inviteLink = window.location.href;

  const handleCopyInviteLink = async () => {
    setCopyStatus("copying");
    try {
      await navigator.clipboard.writeText(inviteLink);
      setCopyStatus("copied");
    } catch {
      linkInput.current?.focus();
      linkInput.current?.select();
      setCopyStatus("failed");
    }
  };

  return (
    <Modal
      opened
      centered
      onClose={closeInviteModal}
      title="Convide pessoas para assistir junto"
    >
      <Stack gap="sm">
        <TextInput label="Link da sala" ref={linkInput} readOnly value={inviteLink} />
        <Button
          color="webgold"
          size="md"
          leftSection={<IconCopy size={18} aria-hidden="true" />}
          loading={copyStatus === "copying"}
          onClick={handleCopyInviteLink}
        >
          Copiar link
        </Button>
        <Text size="sm" role="status">
          {copyStatus === "copied" && "Link copiado."}
          {copyStatus === "failed" && "Não foi possível copiar. Copie o link no campo acima."}
        </Text>
      </Stack>
    </Modal>
  );
};
