export interface NotifyMessage {
  title: string;
  body: string;
}

export interface Notifier {
  name: string;
  send(message: NotifyMessage): Promise<void>;
}
