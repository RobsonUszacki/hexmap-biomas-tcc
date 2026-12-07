import { useEffect, useRef } from "react";

interface VttImportDialogProps {
  base: string;
  onClose: () => void;
}

/** Two steps, since a Foundry scene cannot carry its image. A native modal
 * <dialog>: Esc closes it and focus stays inside. */
export function VttImportDialog({ base, onClose }: VttImportDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (ref.current && !ref.current.open) ref.current.showModal();
  }, []);

  return (
    <dialog ref={ref} className="vtt-dialog" onClose={onClose} aria-labelledby="vtt-dialog-title">
      <h2 id="vtt-dialog-title">Como abrir no Foundry VTT</h2>
      <p>
        O arquivo <code>{base}-vtt.zip</code> foi baixado. Descompacte-o onde quiser: ele traz a imagem do mapa
        (<code>{base}.png</code>) e a cena com a grade hexagonal (<code>{base}.foundry.json</code>).
      </p>
      <p className="vtt-dialog-why">
        A cena não leva a imagem dentro dela porque o Foundry guarda o fundo de uma cena como um arquivo no servidor, e
        a cena só aponta para ele. Por isso são dois passos.
      </p>
      <ol>
        <li>
          <strong>Importar a cena.</strong> Na barra lateral, abra a aba <em>Scenes</em> e clique em{" "}
          <em>Create Scene</em>. Clique com o botão direito na cena nova, escolha <em>Import Data</em> e selecione{" "}
          <code>{base}.foundry.json</code>. A cena vem com o tamanho e a grade hexagonal.
        </li>
        <li>
          <strong>Colocar a imagem.</strong> Clique com o botão direito na cena e escolha <em>Configure</em>. Em{" "}
          <em>Background Image</em>, clique no ícone de pasta, envie <code>{base}.png</code> para a pasta que preferir,
          selecione a imagem e salve.
        </li>
      </ol>
      <p className="vtt-dialog-note">Fantasy Grounds, Owlbear Rodeo e Roll20: veja o LEIA-ME.txt do pacote.</p>
      <form method="dialog">
        <button className="btn btn-primary" autoFocus>
          Entendi
        </button>
      </form>
    </dialog>
  );
}
