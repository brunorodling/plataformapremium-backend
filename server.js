const express = require('express');
const cors = require('cors');
const fetch = require('node-fetch');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

// Configuração do Asaas
const ASAAS_API_KEY = process.env.ASAAS_API_KEY;
const ASAAS_BASE_URL = 'https://api.asaas.com/v3';

// Middleware
app.use(cors());
app.use(express.json());

// Middleware de log
app.use((req, res, next) => {
    console.log(`${new Date().toISOString()} - ${req.method} ${req.path}`);
    next();
});

// Função helper para requisições ao Asaas
async function asaasRequest(endpoint, method = 'GET', body = null) {
    const url = `${ASAAS_BASE_URL}/${endpoint}`;
    
    const options = {
        method,
        headers: {
            'Content-Type': 'application/json',
            'access_token': ASAAS_API_KEY
        }
    };
    
    if (body) {
        options.body = JSON.stringify(body);
    }
    
    const response = await fetch(url, options);
    const data = await response.json();
    
    if (!response.ok) {
        throw new Error(data.errors?.[0]?.description || 'Erro na API do Asaas');
    }
    
    return data;
}

// ==================== ROTAS ====================

// Health check
app.get('/', (req, res) => {
    res.json({ 
        status: 'ok', 
        message: 'Bruno Rodling Payment API',
        version: '1.0.0'
    });
});

// Verificar status da API
app.get('/api/status', async (req, res) => {
    try {
        const result = await asaasRequest('finance/balance');
        res.json({ 
            status: 'connected', 
            message: 'API Asaas conectada com sucesso'
        });
    } catch (error) {
        res.status(500).json({ 
            status: 'error', 
            message: error.message 
        });
    }
});

// ==================== CLIENTES ====================

// Criar ou buscar cliente
app.post('/api/customers', async (req, res) => {
    try {
        const { name, email, cpfCnpj } = req.body;
        
        if (!name || !email || !cpfCnpj) {
            return res.status(400).json({ 
                error: 'Nome, e-mail e CPF são obrigatórios' 
            });
        }
        
        // Limpar CPF
        const cleanCpf = cpfCnpj.replace(/\D/g, '');
        
        // Verificar se cliente já existe
        try {
            const existing = await asaasRequest(`customers?email=${encodeURIComponent(email)}`);
            if (existing.data && existing.data.length > 0) {
                return res.json(existing.data[0]);
            }
        } catch (e) {
            console.log('Cliente não encontrado, criando novo...');
        }
        
        // Criar novo cliente
        const customer = await asaasRequest('customers', 'POST', {
            name,
            email,
            cpfCnpj: cleanCpf,
            notificationDisabled: false
        });
        
        res.json(customer);
    } catch (error) {
        console.error('Erro ao criar cliente:', error);
        res.status(500).json({ error: error.message });
    }
});

// ==================== PAGAMENTOS ====================

// Criar cobrança
app.post('/api/payments', async (req, res) => {
    try {
        const { customerId, value, description, billingType } = req.body;
        
        if (!customerId || !value || !billingType) {
            return res.status(400).json({ 
                error: 'customerId, value e billingType são obrigatórios' 
            });
        }
        
        // Calcular data de vencimento
        const dueDate = new Date();
        dueDate.setDate(dueDate.getDate() + (billingType === 'BOLETO' ? 3 : 1));
        
        const payment = await asaasRequest('payments', 'POST', {
            customer: customerId,
            billingType,
            value: parseFloat(value),
            dueDate: dueDate.toISOString().split('T')[0],
            description: description || 'Pagamento',
            externalReference: `payment_${Date.now()}`
        });
        
        res.json(payment);
    } catch (error) {
        console.error('Erro ao criar pagamento:', error);
        res.status(500).json({ error: error.message });
    }
});

// Obter QR Code PIX
app.get('/api/payments/:id/pix', async (req, res) => {
    try {
        const { id } = req.params;
        const pixData = await asaasRequest(`payments/${id}/pixQrCode`);
        res.json(pixData);
    } catch (error) {
        console.error('Erro ao obter PIX:', error);
        res.status(500).json({ error: error.message });
    }
});

// Obter linha digitável do boleto
app.get('/api/payments/:id/boleto', async (req, res) => {
    try {
        const { id } = req.params;
        const boletoData = await asaasRequest(`payments/${id}/identificationField`);
        res.json(boletoData);
    } catch (error) {
        console.error('Erro ao obter boleto:', error);
        res.status(500).json({ error: error.message });
    }
});

// Verificar status do pagamento
app.get('/api/payments/:id/status', async (req, res) => {
    try {
        const { id } = req.params;
        const payment = await asaasRequest(`payments/${id}`);
        res.json({
            id: payment.id,
            status: payment.status,
            value: payment.value,
            billingType: payment.billingType,
            confirmedDate: payment.confirmedDate
        });
    } catch (error) {
        console.error('Erro ao verificar status:', error);
        res.status(500).json({ error: error.message });
    }
});

// Pagar com cartão de crédito
app.post('/api/payments/:id/pay-with-card', async (req, res) => {
    try {
        const { id } = req.params;
        const { creditCard, creditCardHolderInfo } = req.body;
        
        if (!creditCard || !creditCardHolderInfo) {
            return res.status(400).json({ 
                error: 'Dados do cartão são obrigatórios' 
            });
        }
        
        const result = await asaasRequest(`payments/${id}/payWithCreditCard`, 'POST', {
            creditCard,
            creditCardHolderInfo
        });
        
        res.json(result);
    } catch (error) {
        console.error('Erro ao processar cartão:', error);
        res.status(500).json({ error: error.message });
    }
});

// ==================== WEBHOOK (opcional) ====================

// Receber notificações do Asaas
app.post('/api/webhook', (req, res) => {
    const { event, payment } = req.body;
    
    console.log('Webhook recebido:', event);
    console.log('Pagamento:', payment?.id, payment?.status);
    
    // Aqui você pode implementar lógica adicional
    // como enviar e-mail, atualizar banco de dados, etc.
    
    res.json({ received: true });
});

// ==================== INICIAR SERVIDOR ====================

app.listen(PORT, () => {
    console.log(`
╔════════════════════════════════════════════════════════════╗
║                                                            ║
║   🚀 Bruno Rodling Payment API                             ║
║                                                            ║
║   Servidor rodando em: http://localhost:${PORT}              ║
║                                                            ║
║   Endpoints:                                               ║
║   • GET  /                    - Health check               ║
║   • GET  /api/status          - Status da API Asaas        ║
║   • POST /api/customers       - Criar cliente              ║
║   • POST /api/payments        - Criar cobrança             ║
║   • GET  /api/payments/:id/pix    - QR Code PIX            ║
║   • GET  /api/payments/:id/boleto - Linha digitável        ║
║   • GET  /api/payments/:id/status - Status pagamento       ║
║   • POST /api/payments/:id/pay-with-card - Pagar cartão    ║
║   • POST /api/webhook         - Webhook Asaas              ║
║                                                            ║
╚════════════════════════════════════════════════════════════╝
    `);
});

module.exports = app;
