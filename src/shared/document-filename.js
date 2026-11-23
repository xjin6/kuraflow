// Display names deliberately contain only the recipient and delivery date.
// The file-delivery boundary still normalizes unsafe filesystem characters.
export const deliveryPDFFilename=record=>`${record.store.name}_${record.order.deliveryDate}.pdf`;
