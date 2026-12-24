// "Sahi hai?" card for a spoken change. The screen that shows it runs the 2 second timer for medium risk.
import { Button, Modal } from './ui';

export function ConfirmCard({ text, risk, onYes, onNo }: { text: string; risk: 'medium' | 'high'; onYes: () => void; onNo: () => void }) {
  return (
    <Modal title={risk === 'high' ? 'Pakka?' : 'Theek hai?'} onClose={onNo}>
      <p className="big-text">{text}</p>
      {risk === 'medium' && <p className="muted small">2 second mein apne aap ho jayega. “Ruko” bolein roakne ke liye.</p>}
      <div className="row">
        <Button big onClick={onYes}>Haan</Button>
        <Button big kind="ghost" onClick={onNo}>Nahi</Button>
      </div>
    </Modal>
  );
}
