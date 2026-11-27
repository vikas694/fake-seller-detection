# 🛡️ Seller Shield — Fake Seller Account Detection

![Python](https://img.shields.io/badge/Python-3776AB?logo=python&logoColor=white) ![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?logo=javascript&logoColor=black) ![Machine Learning](https://img.shields.io/badge/ML-Random%20Forest-orange) ![Chrome](https://img.shields.io/badge/Chrome-Extension-4285F4?logo=googlechrome&logoColor=white)

## Overview

Seller Shield is an e-commerce risk assessment prototype using behavioural analytics and machine learning techniques. It helps shoppers identify potentially suspicious listings through a Chrome extension that analyzes product information, ratings and customer reviews.

The project supports Amazon, Flipkart and Myntra and includes a separate Random Forest classification pipeline for experimental seller risk prediction.

## Key Features

- On-demand product page scanning.
- Review sentiment and suspicious keyword analysis.
- Product quality, return and fulfillment indicators.
- Interactive dashboard displaying 16 risk-related indicators.
- Low, medium and high risk classification.
- Offline Random Forest model training.

## Technology Stack

| Component | Technologies |
| --- | --- |
| Frontend | HTML, CSS, JavaScript |
| Browser integration | Chrome Extension API, Manifest V3 |
| Machine learning | Python, scikit-learn, Random Forest |
| Data processing | pandas, MinMaxScaler |
| Data extraction | DOM API, JSON-LD, Fetch API |

## System Workflow

```mermaid
flowchart LR
    A[Product Page] --> B[Data Extraction]
    B --> C[Review Analysis]
    C --> D[Heuristic Risk Scoring]
    D --> E[Extension Dashboard]
```

## Dataset and Machine Learning

The included dataset contains **10,000 records**, with 8,043 label-0 and 1,957 label-1 samples, intended to represent legitimate and suspicious records respectively.

The Random Forest classifier uses four input features:

- Review count
- Average rating
- Discount percentage
- Suspicious keywords

The training pipeline uses an 80:20 stratified train-test split, MinMax scaling for selected features, 200 decision trees and balanced class weights.

## Project Structure

```text
├── manifest.json
├── content.js
├── popup.html
├── popup.js
├── model.json
├── model.pkl
├── scaler.pkl
├── features.pkl
├── seller_simplified_dataset.csv
├── train_model.py
└── README.md
```

## Installation and Usage

1. Clone or download this repository and extract it.
2. Open `chrome://extensions/` in Google Chrome.
3. Enable **Developer mode** and select **Load unpacked**.
4. Choose the project folder containing `manifest.json`.
5. Open a product page on Amazon, Flipkart or Myntra.
6. Open Seller Shield and click **Scan Current Page** to view the risk dashboard.

### Model Training (Optional)

```bash
pip install pandas scikit-learn joblib
python train_model.py
```

Update the dataset path in `train_model.py` before running it. For reliable evaluation, fit preprocessing on training data only.

## Limitations and Future Scope

The extension currently uses rating-based heuristic scoring, not live Random Forest predictions. Some indicators are estimated, and model accuracy has not been independently verified. Risk scores should not be treated as proof of fraud.

Future improvements include:

- Integrating trained ML model inference using FastAPI.
- Improving review analysis with NLP techniques.
- Replacing estimated indicators with measured seller data.
- Evaluating the model using precision, recall, F1-score and ROC-AUC.
- Extending marketplace compatibility and model explainability.
