import type { FastifyInstance } from 'fastify';
import type { Agent } from '../agent/agent.ts';
import { Tenants } from '../tenants.ts';
import { TmsRejected, TmsUnavailable } from '../tms/errors.ts';
import { HttpError } from './app.ts';

const text = (max: number) => ({ type: 'string', minLength: 1, maxLength: max });
const body = (properties: Record<string, unknown>) =>
  ({ schema: { body: { type: 'object', required: Object.keys(properties), properties } } });
const asMessages = (messages: string[]) => messages.map((m) => ({ text: m }));

/** The two test hooks from the brief. Turned on with EVAL_HOOKS=true. */
export function evalRoutes(app: FastifyInstance, agent: Agent, tenants: Tenants) {
  app.post<{ Body: { awb: string; tms_api_key: string } }>(
    '/api/eval/conversations', body({ awb: text(64), tms_api_key: text(256) }), async (request) => {
      const { awb, tms_api_key: apiKey } = request.body;
      const { client } = tenants.connect(apiKey);
      try {
        const [ndr, shipment] = await Promise.all([client.getNdr(awb), client.getShipment(awb)]);
        if (!ndr) throw new HttpError(404, 'No NDR for this AWB');
        const tenantId = Tenants.idFor(apiKey);
        if (ndr.status === 'closed' && !await agent.hasConversation(tenantId, ndr.ndr_id)) throw new HttpError(409, 'This NDR is already closed');
        await tenants.remember(apiKey);
        // The feed keeps the original address; the shipment has the current one.
        const current = { ...ndr, address: shipment.address };
        // Test NDRs all share one phone number, so STOP covers one shipment here.
        const { id, messages } = await agent.start(tenantId, current, shipment, `awb:${awb}`);
        return { conversation_id: id, messages: asMessages(messages) };
      } catch (error) {
        if (error instanceof TmsRejected && (error.status === 401 || error.status === 403)) {
          tenants.forget(apiKey);
          throw new HttpError(401, 'The TMS did not accept this key');
        }
        if (error instanceof TmsRejected) throw new HttpError(error.status === 404 ? 404 : 422, 'The TMS did not accept this AWB');
        if (error instanceof TmsUnavailable) throw new HttpError(503, 'The TMS is not responding, try again');
        throw error;
      }
    });

  app.post<{ Params: { id: string }; Body: { text: string } }>(
    '/api/eval/conversations/:id/messages', body({ text: text(4000) }), async (request) => {
      if (!await agent.load(request.params.id)) throw new HttpError(404, 'Conversation not found');
      return { messages: asMessages(await agent.receive(request.params.id, request.body.text)) };
    });
}
